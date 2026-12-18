package com.openchess.app;

import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.SystemClock;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

/** Offline Chotu-TTS bridge. Android's built-in TextToSpeech is never used. */
@CapacitorPlugin(name = "NativeTts")
public class NativeTtsPlugin extends Plugin {
    private static final String MODEL_ASSET = "models/chotu-tts-v0.3-f32.gguf";
    private static final String MODEL_NAME = "chotu-tts-v0.3-f32.gguf";
    private static final String MODEL_SHA256 =
        "0d99610252c3f4a46e4ca758e3d87ed17ff2f0ae69a767a7d52b11e7c10ca317";
    private static final int SAMPLE_RATE = 24000;

    private final Object stateLock = new Object();
    private final Object audioLock = new Object();
    private ExecutorService speechExecutor;
    private AudioTrack activeTrack;
    private PluginCall activeCall;
    private long generation = 0;
    private volatile boolean destroyed = false;
    private boolean nativeAvailable = false;
    private boolean initialized = false;

    private native boolean nativeInit(String modelPath, int threads);
    private native short[] nativeSpeak(String[] phonemes, String voiceId);
    private native void nativeStop();
    private native String nativeLastError();
    private native void nativeRelease();

    @Override
    public void load() {
        speechExecutor = Executors.newSingleThreadExecutor();
        try {
            System.loadLibrary("openchess_chotu");
            nativeAvailable = true;
        } catch (LinkageError error) {
            // A missing or incompatible ABI/runtime must disable voice, not crash app startup.
            nativeAvailable = false;
        }
    }

    private void emitProgress(double value) {
        JSObject event = new JSObject();
        event.put("progress", value);
        notifyListeners("progress", event);
    }

    private static String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream input = new java.io.FileInputStream(file)) {
            byte[] buffer = new byte[16384];
            int read;
            while ((read = input.read(buffer)) != -1) digest.update(buffer, 0, read);
        }
        StringBuilder out = new StringBuilder();
        for (byte value : digest.digest()) out.append(String.format("%02x", value & 0xff));
        return out.toString();
    }

    private File ensureModelFile() throws Exception {
        File model = new File(getContext().getFilesDir(), MODEL_NAME);
        if (model.isFile() && model.length() == 3691648L &&
            MODEL_SHA256.equals(sha256(model))) return model;

        File temporary = new File(model.getParentFile(), MODEL_NAME + ".tmp");
        temporary.delete();
        try (InputStream input = getContext().getAssets().open(MODEL_ASSET);
             FileOutputStream output = new FileOutputStream(temporary)) {
            byte[] buffer = new byte[32768];
            int read;
            while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
            output.getFD().sync();
        }
        if (temporary.length() != 3691648L || !MODEL_SHA256.equals(sha256(temporary))) {
            temporary.delete();
            throw new IllegalStateException("The bundled Chotu model failed its integrity check");
        }
        if (model.exists() && !model.delete()) {
            temporary.delete();
            throw new IllegalStateException("Could not replace the cached Chotu model");
        }
        if (!temporary.renameTo(model)) {
            temporary.delete();
            throw new IllegalStateException("Could not install the Chotu model");
        }
        return model;
    }

    private void ensureInitialized() throws Exception {
        if (initialized) return;
        if (!nativeAvailable) throw new IllegalStateException("The Chotu native runtime is unavailable");
        File model = ensureModelFile();
        if (!nativeInit(model.getAbsolutePath(), 2)) {
            String detail = nativeLastError();
            throw new IllegalStateException(detail == null || detail.isEmpty()
                ? "Chotu could not initialize" : detail);
        }
        initialized = true;
    }

    private void stopPlayback() {
        AudioTrack track;
        synchronized (audioLock) {
            track = activeTrack;
            activeTrack = null;
        }
        if (track != null) {
            try { if (track.getPlayState() == AudioTrack.PLAYSTATE_PLAYING) track.pause(); } catch (RuntimeException ignored) { }
            try { track.flush(); } catch (RuntimeException ignored) { }
            try { track.stop(); } catch (RuntimeException ignored) { }
            try { track.release(); } catch (RuntimeException ignored) { }
        }
    }

    private long beginCall(PluginCall call) {
        PluginCall previous;
        long token;
        synchronized (stateLock) {
            previous = activeCall;
            activeCall = call;
            token = ++generation;
        }
        if (nativeAvailable) {
            try { nativeStop(); } catch (RuntimeException | UnsatisfiedLinkError ignored) { }
        }
        stopPlayback();
        if (previous != null) previous.resolve();
        return token;
    }

    private boolean isCurrent(long token) {
        synchronized (stateLock) {
            return !destroyed && token == generation && activeCall != null;
        }
    }

    private void finishCall(long token, String error) {
        PluginCall call;
        synchronized (stateLock) {
            if (token != generation || destroyed) return;
            call = activeCall;
            activeCall = null;
        }
        emitProgress(1.0);
        if (call == null) return;
        if (error == null) call.resolve();
        else call.reject(error);
    }

    private void playPcm(short[] pcm, long token) throws Exception {
        if (pcm == null || pcm.length == 0) throw new IllegalStateException("Chotu returned empty audio");
        int minimum = AudioTrack.getMinBufferSize(
            SAMPLE_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
        int bufferSize = Math.max(minimum > 0 ? minimum : 0, 8192);
        AudioAttributes attributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANCE_ACCESSIBILITY)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build();
        AudioFormat format = new AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(SAMPLE_RATE)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build();
        AudioTrack track = new AudioTrack(attributes, format, bufferSize,
            AudioTrack.MODE_STREAM, AudioManager.AUDIO_SESSION_ID_GENERATE);
        if (track.getState() != AudioTrack.STATE_INITIALIZED) {
            track.release();
            throw new IllegalStateException("Android could not initialize the audio output");
        }
        synchronized (audioLock) {
            if (!isCurrent(token)) {
                track.release();
                return;
            }
            activeTrack = track;
        }

        try {
            track.play();
            int offset = 0;
            while (offset < pcm.length && isCurrent(token)) {
                int count = Math.min(4096, pcm.length - offset);
                int written = track.write(pcm, offset, count, AudioTrack.WRITE_BLOCKING);
                if (written < 0) throw new IllegalStateException("Audio output failed (" + written + ")");
                if (written == 0) SystemClock.sleep(5);
                else offset += written;
            }

            long deadline = SystemClock.uptimeMillis() + 30000L;
            while (isCurrent(token) &&
                Integer.toUnsignedLong(track.getPlaybackHeadPosition()) < pcm.length &&
                SystemClock.uptimeMillis() < deadline) {
                SystemClock.sleep(10);
            }
            if (SystemClock.uptimeMillis() >= deadline) {
                throw new IllegalStateException("Audio playback timed out");
            }
        } finally {
            synchronized (audioLock) {
                if (activeTrack == track) activeTrack = null;
            }
            try { track.stop(); } catch (RuntimeException ignored) { }
            try { track.release(); } catch (RuntimeException ignored) { }
        }
    }

    @PluginMethod
    public void speak(PluginCall call) {
        if (destroyed) {
            call.reject("OpenChess is closing");
            return;
        }
        if (!nativeAvailable) {
            call.reject("Chotu's offline voice engine could not be loaded");
            return;
        }

        JSArray array = call.getArray("phonemes");
        String voiceId = call.getString("voiceId", "af_heart");
        if (array == null || array.length() == 0 || array.length() > 64) {
            call.reject("The speech request contains no valid phoneme chunks");
            return;
        }

        List<String> chunks = new ArrayList<>();
        try {
            for (int i = 0; i < array.length(); i++) {
                String value = array.getString(i);
                if (value == null || value.trim().isEmpty()) {
                    call.reject("The speech request contains an empty phoneme chunk");
                    return;
                }
                chunks.add(value);
            }
        } catch (Exception error) {
            call.reject("The speech request contains invalid phoneme data");
            return;
        }

        final String[] phonemes = chunks.toArray(new String[0]);
        final long token = beginCall(call);
        emitProgress(0.0);
        try {
            speechExecutor.execute(() -> {
                try {
                    if (!isCurrent(token)) return;
                    ensureInitialized();
                    if (!isCurrent(token)) return;
                    short[] pcm = nativeSpeak(phonemes, voiceId);
                    if (pcm == null) {
                        if (isCurrent(token)) {
                            String detail = nativeLastError();
                            finishCall(token, detail == null || detail.isEmpty()
                                ? "Chotu could not synthesize this explanation" : detail);
                        }
                        return;
                    }
                    if (isCurrent(token)) playPcm(pcm, token);
                    finishCall(token, null);
                } catch (Exception | LinkageError error) {
                    finishCall(token, error.getMessage() == null
                        ? "Chotu voice playback failed" : error.getMessage());
                }
            });
        } catch (RejectedExecutionException error) {
            finishCall(token, "Chotu voice engine is closing");
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        PluginCall previous;
        synchronized (stateLock) {
            generation++;
            previous = activeCall;
            activeCall = null;
        }
        if (nativeAvailable) {
            try { nativeStop(); } catch (RuntimeException | UnsatisfiedLinkError ignored) { }
        }
        stopPlayback();
        if (previous != null) previous.resolve();
        emitProgress(1.0);
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        destroyed = true;
        PluginCall previous;
        synchronized (stateLock) {
            generation++;
            previous = activeCall;
            activeCall = null;
        }
        if (nativeAvailable) {
            try { nativeStop(); } catch (RuntimeException | UnsatisfiedLinkError ignored) { }
        }
        stopPlayback();
        if (previous != null) previous.resolve();
        if (speechExecutor != null) {
            try {
                speechExecutor.execute(() -> {
                    if (nativeAvailable) {
                        try { nativeRelease(); } catch (RuntimeException | LinkageError ignored) { }
                    }
                });
            } catch (RejectedExecutionException ignored) {
                // The executor is already stopping; native resources die with the process.
            }
            speechExecutor.shutdown();
        }
        super.handleOnDestroy();
    }
}
