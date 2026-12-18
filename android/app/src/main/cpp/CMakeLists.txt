cmake_minimum_required(VERSION 3.22)
project(openchess_chotu LANGUAGES C CXX)

include(FetchContent)

set(CMAKE_POSITION_INDEPENDENT_CODE ON)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# Chotu is the only model linked into the Android runtime. Keep every optional
# desktop/GPU backend off so this stays a small CPU-only arm build.
set(AUDIOCPP_MODEL_SET custom CACHE STRING "" FORCE)
set(AUDIOCPP_MODELS chotu_tts CACHE STRING "" FORCE)
set(AUDIOCPP_DEPLOYMENT_BUILD ON CACHE BOOL "" FORCE)
set(AUDIOCPP_BUILD_C_API_STATIC ON CACHE BOOL "" FORCE)
set(AUDIOCPP_BUILD_C_API ON CACHE BOOL "" FORCE)
set(AUDIOCPP_STATIC_ESPEAK OFF CACHE BOOL "" FORCE)
set(ENGINE_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(ENGINE_BUILD_EXTENDED_TESTS OFF CACHE BOOL "" FORCE)
set(ENGINE_BUILD_MODEL_TESTS OFF CACHE BOOL "" FORCE)
set(ENGINE_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(ENGINE_ENABLE_OPENMP OFF CACHE BOOL "" FORCE)
set(ENGINE_ENABLE_NATIVE_CPU OFF CACHE BOOL "" FORCE)
set(ENGINE_ENABLE_LLAMAFILE OFF CACHE BOOL "" FORCE)
set(ENGINE_ENABLE_CUDA OFF CACHE BOOL "" FORCE)
set(ENGINE_ENABLE_HIP OFF CACHE BOOL "" FORCE)
set(ENGINE_ENABLE_VULKAN OFF CACHE BOOL "" FORCE)
set(ENGINE_ENABLE_WEBGPU OFF CACHE BOOL "" FORCE)
set(ENGINE_ENABLE_SYCL OFF CACHE BOOL "" FORCE)
set(ENGINE_ENABLE_METAL OFF CACHE BOOL "" FORCE)
set(ENGINE_ENABLE_NEON OFF CACHE BOOL "" FORCE)

# ARM64 Android guarantees Advanced SIMD; enable the runtime kernels there.
# Keep 32-bit ARM portable because NEON is not guaranteed on every armeabi-v7a device.
if(ANDROID_ABI STREQUAL "arm64-v8a")
  set(ENGINE_ENABLE_NEON ON CACHE BOOL "" FORCE)
endif()
set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
set(GGML_OPENMP OFF CACHE BOOL "" FORCE)
set(GGML_LLAMAFILE OFF CACHE BOOL "" FORCE)

FetchContent_Declare(
  audio_cpp
  URL https://github.com/0xShug0/audio.cpp/archive/b33f06aec85e8f3646fdf38e2e2d419ea7510066.tar.gz
)
FetchContent_MakeAvailable(audio_cpp)

add_library(openchess_chotu SHARED chotu_jni.cpp)
target_include_directories(openchess_chotu PRIVATE "${audio_cpp_SOURCE_DIR}/include")
target_link_libraries(openchess_chotu PRIVATE audiocpp_static)
target_compile_options(openchess_chotu PRIVATE -fexceptions -frtti)
set_target_properties(openchess_chotu PROPERTIES
  CXX_VISIBILITY_PRESET hidden
  VISIBILITY_INLINES_HIDDEN YES
)
