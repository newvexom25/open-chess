package com.openchess.app;

import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import android.speech.tts.UtteranceProgressListener;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;
import java.util.UUID;

/**
 * Android's native TTS bridge. It uses the user's selected Android speech engine,
 * so offline engines such as Sherpa-ONNX can provide speech without WebView speechSynthesis.
 */
@CapacitorPlugin(name = "NativeTts")
public class NativeTtsPlugin extends Plugin {
    private TextToSpeech tts;
    private volatile boolean ready = false;

    @Override
    public void load() {
        tts = new TextToSpeech(getContext(), status -> {
            ready = status == TextToSpeech.SUCCESS;
            if (ready && tts != null) {
                tts.setSpeechRate(1.0f);
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override
                    public void onStart(String utteranceId) {
                        emitProgress(0.0);
                    }

                    @Override
                    public void onDone(String utteranceId) {
                        emitProgress(1.0);
                    }

                    @Override
                    public void onError(String utteranceId) {
                        emitProgress(1.0);
                    }

                    @Override
                    public void onError(String utteranceId, int errorCode) {
                        emitProgress(1.0);
                    }

                    @Override
                    public void onRangeStart(String utteranceId, int start, int end, int frame) {
                        // Available on Android 8+; lets the review reveal explanation arrows in sync.
                        emitProgress(currentTextLength > 0 ? Math.min(1.0, (double) end / currentTextLength) : 0.0);
                    }
                });
            }
        });
    }

    private volatile int currentTextLength = 0;

    private void emitProgress(double progress) {
        JSObject event = new JSObject();
        event.put("progress", progress);
        notifyListeners("progress", event);
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        String language = call.getString("lang", "en");
        if (text == null || text.trim().isEmpty()) {
            call.resolve();
            return;
        }
        if (!ready || tts == null) {
            call.reject("Android text-to-speech is not ready yet");
            return;
        }

        Locale locale = Locale.forLanguageTag(language);
        int languageStatus = tts.setLanguage(locale);
        if (languageStatus == TextToSpeech.LANG_MISSING_DATA || languageStatus == TextToSpeech.LANG_NOT_SUPPORTED) {
            // English is the model's supported language; fall back to it for unsupported UI locales.
            languageStatus = tts.setLanguage(Locale.ENGLISH);
        }
        if (languageStatus == TextToSpeech.LANG_MISSING_DATA || languageStatus == TextToSpeech.LANG_NOT_SUPPORTED) {
            call.reject("The selected Android speech engine does not support English");
            return;
        }

        String requestedVoice = call.getString("voiceName", "");
        if (requestedVoice != null && !requestedVoice.isEmpty()) {
            Voice selectedVoice = null;
            if (tts.getVoices() != null) {
                for (Voice voice : tts.getVoices()) {
                    if (voice.getName().equalsIgnoreCase(requestedVoice)) {
                        selectedVoice = voice;
                        break;
                    }
                }
            }
            if (selectedVoice == null) {
                call.reject("Voice " + requestedVoice + " is not available in the selected Android TTS engine. Select the Sherpa Kitten Nano engine in Android settings.");
                return;
            }
            tts.setVoice(selectedVoice);
        }

        currentTextLength = text.length();
        String utteranceId = UUID.randomUUID().toString();
        Bundle params = new Bundle();
        int result = tts.speak(text, TextToSpeech.QUEUE_FLUSH, params, utteranceId);
        if (result == TextToSpeech.ERROR) {
            call.reject("Android text-to-speech could not start speaking");
        } else {
            call.resolve();
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (tts != null) tts.stop();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        ready = false;
        if (tts != null) {
            tts.stop();
            tts.shutdown();
            tts = null;
        }
    }
}
