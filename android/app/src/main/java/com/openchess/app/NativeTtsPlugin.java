package com.openchess.app;

import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.SystemClock;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.k2fsa.sherpa.onnx.GeneratedAudio;
import com.k2fsa.sherpa.onnx.GenerationConfig;
import com.k2fsa.sherpa.onnx.OfflineTts;
import com.k2fsa.sherpa.onnx.OfflineTtsConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsKittenModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsMatchaModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsKokoroModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsZipVoiceModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsPocketModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsSupertonicModelConfig;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

/** Offline Kitten Nano TTS bridge powered by Sherpa-ONNX. */
@CapacitorPlugin(name = "NativeTts")
public class NativeTtsPlugin extends Plugin {
    private static final String MODEL_DIR = "kitten-nano-en-v0_1-fp16";
    private static final int SAMPLE_RATE = 24000;
    // Bounded ~24 MB float-sample LRU cache to avoid unbounded native heap growth.
    private static final long MAX_PREPARED_SAMPLES = 6000000L;
    private final Object lock = new Object();
    private final Object ttsLock = new Object();
    private final Object cacheLock = new Object();
    private final LinkedHashMap<String, GeneratedAudio> preparedAudio = new LinkedHashMap<>(8, 0.75f, true);
    private long preparedSamples = 0;
    private ExecutorService executor;
    private ExecutorService prepareExecutor;
    private OfflineTts tts;
    private AudioTrack activeTrack;
    private long generation = 0;
    private volatile boolean destroyed = false;

    @Override
    public void load() {
        executor = Executors.newSingleThreadExecutor();
        prepareExecutor = Executors.newSingleThreadExecutor();
    }

    private void emitProgress(double value) {
        JSObject event = new JSObject();
        event.put("progress", value);
        notifyListeners("progress", event);
    }

    private void copyAssetTree(String assetPath, File destination) throws Exception {
        String[] children = getContext().getAssets().list(assetPath);
        if (children == null || children.length == 0) {
            destination.getParentFile().mkdirs();
            try (InputStream input = getContext().getAssets().open(assetPath);
                 FileOutputStream output = new FileOutputStream(destination)) {
                byte[] buffer = new byte[32768];
                int read;
                while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
                output.getFD().sync();
            }
            return;
        }
        if (!destination.exists() && !destination.mkdirs()) {
            throw new IllegalStateException("Could not create Kitten model directory");
        }
        for (String child : children) {
            copyAssetTree(assetPath + "/" + child, new File(destination, child));
        }
    }

    private File ensureModelDirectory() throws Exception {
        File directory = new File(getContext().getFilesDir(), MODEL_DIR);
        File model = new File(directory, "model.fp16.onnx");
        File voices = new File(directory, "voices.bin");
        File tokens = new File(directory, "tokens.txt");
        File lexicon = new File(directory, "lexicon-en-us.txt");
        if (model.isFile() && voices.isFile() && tokens.isFile() && lexicon.isFile()) return directory;
        if (directory.exists()) deleteTree(directory);
        if (!directory.mkdirs()) throw new IllegalStateException("Could not prepare Kitten model files");
        copyAssetTree("models/" + MODEL_DIR, directory);
        if (!model.isFile() || !voices.isFile() || !tokens.isFile() || !lexicon.isFile()) {
            throw new IllegalStateException("Kitten Nano model package is incomplete");
        }
        return directory;
    }

    private void deleteTree(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteTree(child);
        file.delete();
    }

    private void ensureInitialized() throws Exception {
        if (tts != null) return;
        File dir = ensureModelDirectory();
        OfflineTtsKittenModelConfig kitten = new OfflineTtsKittenModelConfig(
            new File(dir, "model.fp16.onnx").getAbsolutePath(),
            new File(dir, "voices.bin").getAbsolutePath(),
            new File(dir, "tokens.txt").getAbsolutePath(),
            "", 1.0f,
            new File(dir, "lexicon-en-us.txt").getAbsolutePath());
        OfflineTtsModelConfig model = new OfflineTtsModelConfig(
            new OfflineTtsVitsModelConfig(),
            new OfflineTtsMatchaModelConfig(),
            new OfflineTtsKokoroModelConfig(),
            new OfflineTtsZipVoiceModelConfig(),
            kitten,
            new OfflineTtsPocketModelConfig(),
            new OfflineTtsSupertonicModelConfig(),
            Math.max(1, Math.min(2, Runtime.getRuntime().availableProcessors())),
            false, "cpu");
        OfflineTtsConfig config = new OfflineTtsConfig(model, "", "", 1, 0.2f);
        tts = new OfflineTts(null, config);
        if (tts.numSpeakers() != 8) {
            tts.release();
            tts = null;
            throw new IllegalStateException("Kitten Nano did not expose all eight voices");
        }
    }

    private boolean current(long token) {
        synchronized (lock) { return !destroyed && token == generation; }
    }

    private void stopTrack() {
        AudioTrack track;
        synchronized (lock) { track = activeTrack; activeTrack = null; }
        if (track != null) {
            try { track.pause(); } catch (RuntimeException ignored) { }
            try { track.flush(); } catch (RuntimeException ignored) { }
            try { track.stop(); } catch (RuntimeException ignored) { }
            try { track.release(); } catch (RuntimeException ignored) { }
        }
    }

    private String audioKey(String text, int sid, float speed) {
        return sid + "|" + Float.toString(speed) + "|" + text;
    }

    private GeneratedAudio getPreparedAudio(String key) {
        synchronized (cacheLock) {
            return preparedAudio.get(key);
        }
    }

    private boolean hasPreparedAudio(String key) {
        synchronized (cacheLock) {
            return preparedAudio.containsKey(key);
        }
    }

    private void cachePreparedAudio(String key, GeneratedAudio audio) {
        float[] samples = audio == null ? null : audio.getSamples();
        if (samples == null || samples.length == 0 || samples.length > MAX_PREPARED_SAMPLES) return;
        synchronized (cacheLock) {
            GeneratedAudio previous = preparedAudio.remove(key);
            if (previous != null && previous.getSamples() != null) preparedSamples -= previous.getSamples().length;
            Iterator<Map.Entry<String, GeneratedAudio>> it = preparedAudio.entrySet().iterator();
            while (preparedSamples + samples.length > MAX_PREPARED_SAMPLES && it.hasNext()) {
                Map.Entry<String, GeneratedAudio> entry = it.next();
                float[] oldSamples = entry.getValue().getSamples();
                if (oldSamples != null) preparedSamples -= oldSamples.length;
                it.remove();
            }
            preparedAudio.put(key, audio);
            preparedSamples += samples.length;
        }
    }

    private GeneratedAudio generateAudio(String text, int sid, float speed, Long token) throws Exception {
        synchronized (ttsLock) {
            GeneratedAudio prepared = getPreparedAudio(audioKey(text, sid, speed));
            if (prepared != null) return prepared;
            ensureInitialized();
            GenerationConfig config = new GenerationConfig();
            config.setSid(sid);
            config.setSpeed(speed);
            config.setSilenceScale(0.2f);
            return tts.generateWithConfigAndCallback(text, config, samples -> {
                if (token != null && current(token)) emitProgress(0.5);
                return token == null || current(token) ? 1 : 0;
            });
        }
    }

    private void play(GeneratedAudio audio, long token) throws Exception {
        float[] samples = audio.getSamples();
        int rate = audio.getSampleRate();
        if (samples == null || samples.length == 0 || rate <= 0) {
            throw new IllegalStateException("Kitten Nano generated empty audio");
        }
        int min = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
        int buffer = Math.max(min > 0 ? min : 0, 8192);
        AudioTrack track = new AudioTrack(
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build(),
            new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build(),
            buffer, AudioTrack.MODE_STREAM, AudioManager.AUDIO_SESSION_ID_GENERATE);
        if (track.getState() != AudioTrack.STATE_INITIALIZED) {
            track.release();
            throw new IllegalStateException("Android could not initialize audio output");
        }
        synchronized (lock) {
            if (!current(token)) { track.release(); return; }
            activeTrack = track;
        }
        try {
            track.play();
            short[] chunk = new short[2048];
            int offset = 0;
            while (offset < samples.length && current(token)) {
                int count = Math.min(chunk.length, samples.length - offset);
                for (int i = 0; i < count; i++) {
                    float value = Math.max(-1f, Math.min(1f, samples[offset + i]));
                    chunk[i] = (short) (value * 32767f);
                }
                int written = track.write(chunk, 0, count, AudioTrack.WRITE_BLOCKING);
                if (written < 0) throw new IllegalStateException("Audio output failed: " + written);
                if (written == 0) SystemClock.sleep(5); else offset += written;
            }
            long deadline = SystemClock.uptimeMillis() + 30000L;
            while (current(token) &&
                Integer.toUnsignedLong(track.getPlaybackHeadPosition()) < samples.length &&
                SystemClock.uptimeMillis() < deadline) SystemClock.sleep(10);
            if (SystemClock.uptimeMillis() >= deadline) throw new IllegalStateException("Audio playback timed out");
        } finally {
            synchronized (lock) { if (activeTrack == track) activeTrack = null; }
            try { track.stop(); } catch (RuntimeException ignored) { }
            track.release();
        }
    }

    @PluginMethod
    public void speak(PluginCall call) {
        final String text = call.getString("text", "").trim();
        final int sid = call.getInt("sid", 0);
        final double requestedSpeed = call.getDouble("speed", 1.0);
        final float speed = (float) Math.max(0.75, Math.min(1.5, requestedSpeed));
        if (text.isEmpty() || text.length() > 4000) {
            call.reject("Speech text is empty or too long");
            return;
        }
        if (sid < 0 || sid > 7) {
            call.reject("Kitten Nano voice must be between 0 and 7");
            return;
        }
        final long token;
        synchronized (lock) {
            if (destroyed) { call.reject("OpenChess is closing"); return; }
            generation++;
            token = generation;
        }
        stopTrack();
        emitProgress(0.0);
        try {
            executor.execute(() -> {
                try {
                    if (!current(token)) return;
                    GeneratedAudio audio = getPreparedAudio(audioKey(text, sid, speed));
                    if (audio == null) audio = generateAudio(text, sid, speed, token);
                    if (current(token)) play(audio, token);
                    if (current(token)) {
                        emitProgress(1.0);
                        call.resolve();
                    }
                } catch (Exception | LinkageError error) {
                    if (current(token)) call.reject(error.getMessage() == null ? "Kitten Nano speech failed" : error.getMessage());
                }
            });
        } catch (RejectedExecutionException error) {
            call.reject("Kitten Nano voice engine is closing");
        }
    }

    @PluginMethod
    public void prepare(PluginCall call) {
        final String text = call.getString("text", "").trim();
        final int sid = call.getInt("sid", 0);
        final double requestedSpeed = call.getDouble("speed", 1.0);
        final float speed = (float) Math.max(0.75, Math.min(1.5, requestedSpeed));
        if (text.isEmpty() || text.length() > 4000) {
            call.reject("Speech text is empty or too long");
            return;
        }
        if (sid < 0 || sid > 7) {
            call.reject("Kitten Nano voice must be between 0 and 7");
            return;
        }
        final String key = audioKey(text, sid, speed);
        if (hasPreparedAudio(key)) { call.resolve(); return; }
        if (destroyed) { call.reject("OpenChess is closing"); return; }
        try {
            prepareExecutor.execute(() -> {
                try {
                    if (destroyed) return;
                    if (!hasPreparedAudio(key)) cachePreparedAudio(key, generateAudio(text, sid, speed, null));
                    call.resolve();
                } catch (Exception | LinkageError error) {
                    call.reject(error.getMessage() == null ? "Kitten Nano audio preparation failed" : error.getMessage());
                }
            });
        } catch (RejectedExecutionException error) {
            call.reject("Kitten Nano voice engine is closing");
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        synchronized (lock) { generation++; }
        stopTrack();
        emitProgress(1.0);
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (lock) { destroyed = true; generation++; }
        stopTrack();
        if (executor != null) executor.shutdownNow();
        if (prepareExecutor != null) prepareExecutor.shutdownNow();
        synchronized (ttsLock) {
            if (tts != null) { tts.release(); tts = null; }
        }
        synchronized (cacheLock) {
            preparedAudio.clear();
            preparedSamples = 0;
        }
        super.handleOnDestroy();
    }
}
