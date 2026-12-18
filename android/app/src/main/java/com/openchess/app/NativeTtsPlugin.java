package com.openchess.app;

import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

/**
 * Stable Android speech bridge.
 *
 * Deliberately uses Android's installed TextToSpeech service rather than loading an
 * ONNX/JNI inference runtime inside the app process. This avoids native model crashes,
 * large in-memory waveform allocations, and AudioTrack lifecycle races during review.
 */
@CapacitorPlugin(name = "NativeTts")
public class NativeTtsPlugin extends Plugin {
    private TextToSpeech tts;
    private boolean ready = false;
    private PluginCall pendingCall;
    private String pendingUtteranceId;
    private boolean destroyed = false;

    @Override
    public void load() {
        tts = new TextToSpeech(getContext(), status -> {
            if (destroyed) return;
            ready = status == TextToSpeech.SUCCESS;
            if (ready && tts != null) {
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) {
                        if (id.equals(pendingUtteranceId)) emitProgress(0.0);
                    }
                    @Override public void onDone(String id) {
                        if (id.equals(pendingUtteranceId)) finishCall(id, null);
                    }
                    @Override public void onError(String id) {
                        if (id.equals(pendingUtteranceId)) finishCall(id, "Android speech synthesis failed");
                    }
                    @Override public void onError(String id, int errorCode) {
                        if (id.equals(pendingUtteranceId)) finishCall(id, "Android speech synthesis failed (" + errorCode + ")");
                    }
                });
            }
        });
    }

    private void emitProgress(double value) {
        JSObject event = new JSObject();
        event.put("progress", value);
        notifyListeners("progress", event);
    }

    private void finishCall(String id, String error) {
        if (pendingUtteranceId == null || !pendingUtteranceId.equals(id)) return;
        PluginCall call = pendingCall;
        pendingCall = null;
        pendingUtteranceId = null;
        emitProgress(1.0);
        if (call == null) return;
        if (error == null) call.resolve();
        else call.reject(error);
    }

    private void stopCurrent(boolean resolve) {
        PluginCall previous = pendingCall;
        pendingCall = null;
        pendingUtteranceId = null;
        if (tts != null && ready) {
            try { tts.stop(); } catch (RuntimeException ignored) { }
        }
        emitProgress(1.0);
        if (resolve && previous != null) previous.resolve();
    }

    @PluginMethod
    public synchronized void speak(PluginCall call) {
        String text = call.getString("text", "").trim();
        String language = call.getString("lang", "en");
        int voiceId = Math.max(0, Math.min(3, call.getInt("voiceId", 0)));
        if (text.isEmpty()) {
            call.resolve();
            return;
        }
        if (!ready || tts == null) {
            call.reject("Android's installed speech service is not ready");
            return;
        }

        stopCurrent(true);
        String requestedLanguage = language == null || language.isEmpty() ? "en" : language;
        // "en" is ambiguous on Android and often resolves to the device's regional
        // default (commonly en-IN). Use a predictable English coach accent instead.
        if (requestedLanguage.equalsIgnoreCase("en") || requestedLanguage.toLowerCase(Locale.ROOT).startsWith("en-")) {
            requestedLanguage = "en-US";
        }
        Locale locale = Locale.forLanguageTag(requestedLanguage);
        int languageResult = tts.setLanguage(locale);
        if (languageResult == TextToSpeech.LANG_MISSING_DATA ||
            languageResult == TextToSpeech.LANG_NOT_SUPPORTED) {
            call.reject("The installed Android speech service does not support " + locale.toLanguageTag());
            return;
        }

        // Prefer distinct installed voices when Android exposes them. Devices with only
        // one installed voice still get four predictable pitch/rate profiles.
        try {
            Set<Voice> available = tts.getVoices();
            if (available != null) {
                List<Voice> matching = new ArrayList<>();
                for (Voice voice : available) {
                    if (voice.getLocale() != null &&
                        voice.getLocale().getLanguage().equalsIgnoreCase(locale.getLanguage())) {
                        matching.add(voice);
                    }
                }
                matching.sort(Comparator
                    .comparingInt((Voice voice) -> voice.getLocale().getCountry().equalsIgnoreCase(locale.getCountry()) ? 0 :
                        voice.getLocale().getCountry().equalsIgnoreCase("GB") ? 1 :
                        voice.getLocale().getCountry().equalsIgnoreCase("AU") ? 2 :
                        voice.getLocale().getCountry().equalsIgnoreCase("CA") ? 3 :
                        voice.getLocale().getCountry().equalsIgnoreCase("IN") ? 5 : 4)
                    .thenComparing(Voice::getName));
                if (!matching.isEmpty()) {
                    Voice selected = matching.get(Math.min(voiceId, matching.size() - 1));
                    tts.setVoice(selected);
                }
            }
        } catch (RuntimeException ignored) {
            // Voice enumeration differs across Android TTS providers; pitch profiles remain available.
        }

        float[] pitches = {0.96f, 1.10f, 0.84f, 1.02f};
        float[] rates = {1.00f, 0.98f, 0.94f, 1.04f};
        tts.setPitch(pitches[voiceId]);
        tts.setSpeechRate(rates[voiceId]);

        String id = UUID.randomUUID().toString();
        pendingCall = call;
        pendingUtteranceId = id;
        int result = tts.speak(text, TextToSpeech.QUEUE_FLUSH, new Bundle(), id);
        if (result == TextToSpeech.ERROR) {
            pendingCall = null;
            pendingUtteranceId = null;
            call.reject("Android's installed speech service could not start");
        }
    }

    @PluginMethod
    public synchronized void stop(PluginCall call) {
        stopCurrent(true);
        call.resolve();
    }

    @Override
    protected synchronized void handleOnDestroy() {
        destroyed = true;
        stopCurrent(false);
        ready = false;
        if (tts != null) {
            try { tts.shutdown(); } catch (RuntimeException ignored) { }
            tts = null;
        }
        super.handleOnDestroy();
    }
}
