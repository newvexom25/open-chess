package com.openchess.app;

import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.k2fsa.sherpa.onnx.GeneratedAudio;
import com.k2fsa.sherpa.onnx.OfflineTts;
import com.k2fsa.sherpa.onnx.OfflineTtsConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsMatchaModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsKokoroModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsZipVoiceModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsPocketModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsSupertonicModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsKittenModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Offline coach speech. Requests are generation-tagged so a fast move change or Stop
 * invalidates stale synthesis/playback before it can restart audio.
 */
@CapacitorPlugin(name = "NativeTts")
public class NativeTtsPlugin extends Plugin {
    private static final String MODEL_DIR = "kitten-nano-en-v0_1-fp16";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicLong generation = new AtomicLong(0);
    private volatile OfflineTts kitten;
    private volatile AudioTrack audioTrack;
    private volatile TextToSpeech systemTts;
    private volatile boolean systemTtsReady = false;

    @Override
    public void load() {
        systemTts = new TextToSpeech(getContext(), status -> {
            systemTtsReady = status == TextToSpeech.SUCCESS;
            if (systemTtsReady && systemTts != null) {
                systemTts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) { emitProgress(0.0); }
                    @Override public void onDone(String id) { emitProgress(1.0); }
                    @Override public void onError(String id) { emitProgress(1.0); }
                    @Override public void onError(String id, int code) { emitProgress(1.0); }
                });
            }
        });
    }

    private void emitProgress(double progress) {
        JSObject event = new JSObject();
        event.put("progress", progress);
        notifyListeners("progress", event);
    }

    private boolean isCurrent(long request) {
        return generation.get() == request;
    }

    private void copyAssetIfMissing(String assetPath, File destination) throws Exception {
        if (destination.exists() && destination.length() > 0) return;
        File parent = destination.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            throw new IllegalStateException("Could not create the offline voice model folder");
        }
        File temporary = new File(destination.getAbsolutePath() + ".part");
        try (InputStream input = getContext().getAssets().open(assetPath);
             FileOutputStream output = new FileOutputStream(temporary)) {
            byte[] buffer = new byte[64 * 1024];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            output.getFD().sync();
        }
        if (!temporary.renameTo(destination)) {
            temporary.delete();
            throw new IllegalStateException("Could not prepare " + destination.getName());
        }
    }

    private synchronized OfflineTts getKitten() throws Exception {
        if (kitten != null) return kitten;
        File folder = new File(getContext().getFilesDir(), MODEL_DIR);
        File model = new File(folder, "model.fp16.onnx");
        File tokens = new File(folder, "tokens.txt");
        File voices = new File(folder, "voices.bin");
        copyAssetIfMissing(MODEL_DIR + "/model.fp16.onnx", model);
        copyAssetIfMissing(MODEL_DIR + "/tokens.txt", tokens);
        copyAssetIfMissing(MODEL_DIR + "/voices.bin", voices);

        OfflineTtsKittenModelConfig kittenConfig = new OfflineTtsKittenModelConfig(
            model.getAbsolutePath(), voices.getAbsolutePath(), tokens.getAbsolutePath(), "", 1.0f, "");
        OfflineTtsModelConfig modelConfig = new OfflineTtsModelConfig(
            new OfflineTtsVitsModelConfig("", "", "", "", "", 0.667f, 0.8f, 1.0f),
            new OfflineTtsMatchaModelConfig("", "", "", "", "", "", 1.0f, 1.0f),
            new OfflineTtsKokoroModelConfig("", "", "", "", "", "", "", 1.0f),
            new OfflineTtsZipVoiceModelConfig("", "", "", "", "", "", 0.1f, 0.5f, 0.1f, 1.0f),
            kittenConfig,
            new OfflineTtsPocketModelConfig("", "", "", "", "", "", "", 50),
            new OfflineTtsSupertonicModelConfig("", "", "", "", "", "", ""),
            Math.max(1, Math.min(2, Runtime.getRuntime().availableProcessors())), false, "cpu");
        OfflineTtsConfig config = new OfflineTtsConfig(modelConfig, "", "", 1, 0.2f);
        OfflineTts created = new OfflineTts(getContext().getAssets(), config);
        if (created.numSpeakers() < 4) {
            created.release();
            throw new IllegalStateException("The bundled voice model does not contain the expected speakers");
        }
        kitten = created;
        return created;
    }

    @PluginMethod
    public void speak(PluginCall call) {
        final String text = call.getString("text", "");
        final int voiceId = Math.max(0, Math.min(3, call.getInt("voiceId", 0)));
        final float speed = Math.max(0.75f, Math.min(1.25f, call.getFloat("speed", 1.0f)));
        if (text == null || text.trim().isEmpty()) {
            call.resolve();
            return;
        }

        // New speech supersedes every older request, including one still synthesizing.
        final long request = generation.incrementAndGet();
        worker.execute(() -> {
            try {
                if (!isCurrent(request)) { call.resolve(); return; }
                OfflineTts engine = getKitten();
                if (!isCurrent(request)) { call.resolve(); return; }
                GeneratedAudio audio = engine.generate(text, voiceId, speed);
                if (!isCurrent(request)) { call.resolve(); return; }
                playGeneratedAudio(audio, call, request);
            } catch (Throwable error) {
                // Includes linkage/runtime errors from optional native model setup; never crash the WebView host.
                if (!isCurrent(request)) { call.resolve(); return; }
                speakWithSystemFallback(text, call, request, error);
            }
        });
    }

    private void playGeneratedAudio(GeneratedAudio audio, PluginCall call, long request) {
        float[] samples = audio.getSamples();
        if (samples == null || samples.length == 0) {
            call.reject("The offline voice model returned no audio");
            return;
        }

        int sampleRate = audio.getSampleRate();
        int minBuffer = AudioTrack.getMinBufferSize(
            sampleRate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
        if (minBuffer <= 0) {
            call.reject("Android returned an invalid audio buffer size");
            return;
        }
        int bufferBytes = Math.max(minBuffer, 8192);
        AudioTrack track = new AudioTrack(
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_ACCESSIBILITY)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build(),
            new AudioFormat.Builder().setSampleRate(sampleRate)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build(),
            bufferBytes, AudioTrack.MODE_STREAM, 0);
        if (track.getState() != AudioTrack.STATE_INITIALIZED) {
            track.release();
            call.reject("Android could not open audio playback");
            return;
        }

        audioTrack = track;
        short[] chunk = new short[4096];
        try {
            track.play();
            emitProgress(0.0);
            int offset = 0;
            while (offset < samples.length && isCurrent(request)) {
                int count = Math.min(chunk.length, samples.length - offset);
                for (int i = 0; i < count; i++) {
                    float value = Math.max(-1.0f, Math.min(1.0f, samples[offset + i]));
                    chunk[i] = (short) (value * 32767.0f);
                }
                int written = track.write(chunk, 0, count);
                if (written <= 0) throw new IllegalStateException("Could not queue generated speech audio");
                offset += written;
                emitProgress(Math.min(1.0, (double) offset / samples.length));
            }
            while (isCurrent(request) && track.getPlaybackHeadPosition() < samples.length) {
                try { Thread.sleep(40); } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
            call.resolve();
        } catch (Throwable error) {
            if (isCurrent(request)) call.reject("Offline speech playback failed: " + error.getMessage());
            else call.resolve();
        } finally {
            if (audioTrack == track) audioTrack = null;
            try { track.stop(); } catch (Exception ignored) { }
            track.release();
            if (isCurrent(request)) emitProgress(1.0);
        }
    }

    private void speakWithSystemFallback(String text, PluginCall call, long request, Throwable cause) {
        TextToSpeech fallback = systemTts;
        if (!isCurrent(request)) { call.resolve(); return; }
        if (!systemTtsReady || fallback == null) {
            call.reject("Offline voice model could not start: " + cause.getMessage());
            return;
        }
        int result = fallback.speak(text, TextToSpeech.QUEUE_FLUSH, new Bundle(), UUID.randomUUID().toString());
        if (result == TextToSpeech.ERROR) call.reject("Android's fallback speech engine could not start");
        else call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        generation.incrementAndGet();
        AudioTrack track = audioTrack;
        if (track != null) {
            try { track.pause(); track.flush(); track.stop(); } catch (Exception ignored) { }
        }
        TextToSpeech fallback = systemTts;
        if (fallback != null) fallback.stop();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        generation.incrementAndGet();
        AudioTrack track = audioTrack;
        if (track != null) {
            try { track.stop(); } catch (Exception ignored) { }
        }
        if (systemTts != null) {
            systemTts.stop();
            systemTts.shutdown();
            systemTts = null;
        }
        worker.shutdownNow();
        OfflineTts engine = kitten;
        kitten = null;
        if (engine != null) engine.release();
    }
}
