#include <jni.h>
#include <audiocpp.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <exception>
#include <iterator>
#include <limits>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace {
std::mutex g_mutex;
std::atomic<bool> g_cancelled{false};
audiocpp_registry * g_registry = nullptr;
audiocpp_model * g_model = nullptr;
audiocpp_session * g_session = nullptr;
std::string g_error;

void set_error(const char * fallback) {
    const char * detail = audiocpp_last_error();
    g_error = detail && *detail ? detail : fallback;
}

void release_locked() {
    if (g_session) audiocpp_session_free(g_session);
    if (g_model) audiocpp_model_free(g_model);
    if (g_registry) audiocpp_registry_free(g_registry);
    g_session = nullptr;
    g_model = nullptr;
    g_registry = nullptr;
}

std::string from_java(JNIEnv * env, jstring value) {
    if (!value) return {};
    const char * chars = env->GetStringUTFChars(value, nullptr);
    if (!chars) return {};
    std::string result(chars);
    env->ReleaseStringUTFChars(value, chars);
    return result;
}

bool check(audiocpp_status status, const char * fallback) {
    if (status == AUDIOCPP_OK) return true;
    set_error(fallback);
    return false;
}

void set_exception_error(const char * fallback) {
    try { g_error = fallback; } catch (...) { }
}
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_openchess_app_NativeTtsPlugin_nativeInit(
    JNIEnv * env, jobject, jstring model_path, jint threads) {
    try {
        std::lock_guard<std::mutex> lock(g_mutex);
        if (g_session) return JNI_TRUE;
        g_error.clear();
        const std::string path = from_java(env, model_path);
        if (path.empty()) {
            g_error = "Chotu model path is empty";
            return JNI_FALSE;
        }

        if (!check(audiocpp_registry_create(nullptr, &g_registry),
                   "Could not create the audio.cpp model registry")) {
            release_locked();
            return JNI_FALSE;
        }

        audiocpp_model_config model_config{};
        model_config.family_hint = "chotu_tts";
        if (!check(audiocpp_model_load(g_registry, path.c_str(), &model_config,
                                       nullptr, &g_model),
                   "Could not load the Chotu model")) {
            release_locked();
            return JNI_FALSE;
        }

        audiocpp_backend_config backend{};
        backend.backend = "cpu";
        backend.device = 0;
        backend.threads = std::max(1, static_cast<int>(threads));
        if (!check(audiocpp_session_create(g_model, "tts", "offline", &backend,
                                           nullptr, &g_session),
                   "Could not create the Chotu CPU session")) {
            release_locked();
            return JNI_FALSE;
        }
        return JNI_TRUE;
    } catch (const std::exception & error) {
        std::lock_guard<std::mutex> lock(g_mutex);
        release_locked();
        try { g_error = error.what(); } catch (...) { }
        return JNI_FALSE;
    } catch (...) {
        std::lock_guard<std::mutex> lock(g_mutex);
        release_locked();
        set_exception_error("Unexpected Chotu initialization error");
        return JNI_FALSE;
    }
}

extern "C" JNIEXPORT jshortArray JNICALL
Java_com_openchess_app_NativeTtsPlugin_nativeSpeak(
    JNIEnv * env, jobject, jobjectArray phonemes, jstring voice_id) {
    try {
        std::lock_guard<std::mutex> lock(g_mutex);
        g_error.clear();
        g_cancelled.store(false);
        if (!g_session || !phonemes || !voice_id) {
            g_error = "Chotu is not initialized or the request is incomplete";
            return nullptr;
        }

        const jsize count = env->GetArrayLength(phonemes);
        if (count <= 0 || count > 64) {
            g_error = "Chotu expects between 1 and 64 phoneme chunks";
            return nullptr;
        }

        std::vector<std::string> owned;
        std::vector<const char *> values;
        owned.reserve(static_cast<size_t>(count));
        values.reserve(static_cast<size_t>(count));
        for (jsize i = 0; i < count; ++i) {
            auto item = static_cast<jstring>(env->GetObjectArrayElement(phonemes, i));
            if (!item) {
                g_error = "A Chotu phoneme chunk is empty";
                return nullptr;
            }
            owned.push_back(from_java(env, item));
            env->DeleteLocalRef(item);
            if (owned.back().empty()) {
                g_error = "A Chotu phoneme chunk is empty";
                return nullptr;
            }
        }
        for (const auto & item : owned) values.push_back(item.c_str());

        const std::string voice = from_java(env, voice_id);
        static const char * allowed[] = {
            "af_heart", "af_bella", "af_nicole", "am_adam",
            "am_fenrir", "am_michael", "bf_emma", "bm_lewis"
        };
        if (std::find_if(std::begin(allowed), std::end(allowed),
                         [&](const char * candidate) { return voice == candidate; }) == std::end(allowed)) {
            g_error = "Unknown Chotu voice";
            return nullptr;
        }

        std::unique_ptr<audiocpp_request, decltype(&audiocpp_request_free)> request(
            audiocpp_request_create(), &audiocpp_request_free);
        if (!request) {
            g_error = "Could not allocate a Chotu request";
            return nullptr;
        }

        if (!check(audiocpp_request_set_option(request.get(), "voice_id", voice.c_str()),
                   "Could not select the Chotu voice") ||
            !check(audiocpp_request_set_option_array(request.get(), "phonemes",
                                                       values.data(), values.size()),
                   "Could not set Chotu phonemes")) {
            return nullptr;
        }

        audiocpp_result * raw_result = nullptr;
        if (!check(audiocpp_session_run(g_session, request.get(), &raw_result),
                   "Chotu synthesis failed")) {
            if (raw_result) audiocpp_result_free(raw_result);
            return nullptr;
        }
        std::unique_ptr<audiocpp_result, decltype(&audiocpp_result_free)> result(
            raw_result, &audiocpp_result_free);

        if (g_cancelled.load()) return nullptr;

        const float * samples = nullptr;
        size_t frames = 0;
        int sample_rate = 0;
        int channels = 0;
        if (!check(audiocpp_result_audio(result.get(), &samples, &frames,
                                         &sample_rate, &channels),
                   "Chotu returned no audio") ||
            sample_rate != 24000 || channels != 1 ||
            frames == 0 || frames > static_cast<size_t>(std::numeric_limits<jsize>::max())) {
            if (g_error.empty()) g_error = "Chotu returned an invalid audio buffer";
            return nullptr;
        }

        std::vector<jshort> pcm(frames);
        for (size_t i = 0; i < frames; ++i) {
            const float value = std::clamp(samples[i], -1.0f, 1.0f);
            pcm[i] = static_cast<jshort>(std::lrint(value * 32767.0f));
        }
        if (g_cancelled.load()) return nullptr;

        jshortArray output = env->NewShortArray(static_cast<jsize>(pcm.size()));
        if (!output) return nullptr;
        env->SetShortArrayRegion(output, 0, static_cast<jsize>(pcm.size()), pcm.data());
        if (env->ExceptionCheck()) {
            env->DeleteLocalRef(output);
            return nullptr;
        }
        return output;
    } catch (const std::exception & error) {
        try { g_error = error.what(); } catch (...) { }
        return nullptr;
    } catch (...) {
        set_exception_error("Unexpected Chotu synthesis error");
        return nullptr;
    }
}

extern "C" JNIEXPORT void JNICALL
Java_com_openchess_app_NativeTtsPlugin_nativeStop(JNIEnv *, jobject) {
    g_cancelled.store(true);
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_openchess_app_NativeTtsPlugin_nativeLastError(JNIEnv * env, jobject) {
    std::lock_guard<std::mutex> lock(g_mutex);
    return env->NewStringUTF(g_error.c_str());
}

extern "C" JNIEXPORT void JNICALL
Java_com_openchess_app_NativeTtsPlugin_nativeRelease(JNIEnv *, jobject) {
    std::lock_guard<std::mutex> lock(g_mutex);
    g_cancelled.store(true);
    release_locked();
}
