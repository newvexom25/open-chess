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

/**
 * Native offline coach speech. Kitten Nano is run in-process so OpenChess can select
 * individual speakers instead of relying on the single voice exposed by an Android TTS service.
 */
@CapacitorPlugin(name = "NativeTts")
public class NativeTtsPlugin extends Plugin {
    private static final String MODEL_DIR = "kitten-nano-en-v0_1-fp16";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile OfflineTts kitten;
    private volatile AudioTrack audioTrack;
    private volatile TextToSpeech systemTts;
    private volatile boolean systemTtsReady = false;
    private volatile boolean stopRequested = false;
    private volatile int currentTextLength = 0;

    @Override
    public void load() {
        // A fallback for older installs or a damaged/missing model archive.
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
        String text = call.getString("text", "");
        int voiceId = Math.max(0, Math.min(3, call.getInt("voiceId", 0)));
        float speed = Math.max(0.75f, Math.min(1.25f, call.getFloat("speed", 1.0f)));
        if (text == null || text.trim().isEmpty()) {
            call.resolve();
            return;
        }
        stopRequested = false;
        currentTextLength = text.length();
        worker.execute(() -> {
            try {
                OfflineTts engine = getKitten();
                if (stopRequested) { call.resolve(); return; }
                GeneratedAudio audio = engine.generate(text, voiceId, speed);
                if (stopRequested) { call.resolve(); return; }
                playGeneratedAudio(audio, call);
            } catch (Exception error) {
                // Keep speech available if the optional offline model could not be loaded.
                speakWithSystemFallback(text, call, error);
            }
        });
    }

    private void playGeneratedAudio(GeneratedAudio audio, PluginCall call) {
        float[] samples = audio.getSamples();
        if (samples == null || samples.length == 0) {
            call.reject("The offline voice model returned no audio");
            return;
        }
        short[] pcm = new short[samples.length];
        for (int i = 0; i < samples.length; i++) {
            float value = Math.max(-1.0f, Math.min(1.0f, samples[i]));
            pcm[i] = (short) (value * 32767.0f);
        }

        int minBuffer = AudioTrack.getMinBufferSize(
            audio.getSampleRate(), AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
        int bufferBytes = Math.max(minBuffer, pcm.length * 2);
        AudioTrack track = new AudioTrack(
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_ACCESSIBILITY)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build(),
            new AudioFormat.Builder().setSampleRate(audio.getSampleRate())
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build(),
            bufferBytes, AudioTrack.MODE_STATIC, 0);
        if (track.getState() != AudioTrack.STATE_INITIALIZED) {
            track.release();
            call.reject("Android could not open audio playback");
            return;
        }

        audioTrack = track;
        try {
            int written = track.write(pcm, 0, pcm.length);
            if (written < 0) throw new IllegalStateException("Could not queue generated speech audio");
            if (stopRequested) { call.resolve(); return; }
            track.play();
            emitProgress(0.0);
            while (!stopRequested && track.getPlaybackHeadPosition() < pcm.length) {
                emitProgress(Math.min(1.0, (double) track.getPlaybackHeadPosition() / pcm.length));
                try { Thread.sleep(60); } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    stopRequested = true;
                }
            }
            if (stopRequested) track.pause();
            else emitProgress(1.0);
            call.resolve();
        } catch (Exception error) {
            call.reject("Offline speech playback failed: " + error.getMessage());
        } finally {
            audioTrack = null;
            track.release();
        }
    }

    private void speakWithSystemFallback(String text, PluginCall call, Exception cause) {
        TextToSpeech fallback = systemTts;
        if (!systemTtsReady || fallback == null || stopRequested) {
            call.reject("Offline voice model could not start: " + cause.getMessage());
            return;
        }
        int result = fallback.speak(text, TextToSpeech.QUEUE_FLUSH, new Bundle(), UUID.randomUUID().toString());
        if (result == TextToSpeech.ERROR) call.reject("Android's fallback speech engine could not start");
        else call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopRequested = true;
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
        stopRequested = true;
        AudioTrack track = audioTrack;
        if (track != null) {
            try { track.stop(); } catch (Exception ignored) { }
            track.release();
            audioTrack = null;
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
