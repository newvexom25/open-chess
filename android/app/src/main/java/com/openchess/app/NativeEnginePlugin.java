package com.openchess.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import com.getcapacitor.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.zip.GZIPInputStream;\nimport java.net.HttpURLConnection;\nimport java.net.URL;

/** Installs and runs trusted Android ARM64 UCI engines from a .tar.gz archive. */
@CapacitorPlugin(name = "NativeEngine")
public class NativeEnginePlugin extends Plugin {
    private static final long MAX_BINARY = 180L * 1024L * 1024L;
    private final Map<String, Process> processes = new ConcurrentHashMap<>();
    private final Map<String, BufferedWriter> writers = new ConcurrentHashMap<>();
    private final Map<String, Thread> readers = new ConcurrentHashMap<>();

    @PluginMethod
    public void chooseArchive(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        startActivityForResult(call, intent, "archiveChosen");
    }

    @ActivityCallback
    private void archiveChosen(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("No engine archive was selected.");
            return;
        }
        Uri uri = result.getData().getData();
        // Decompressing a large release archive must never block the WebView/UI thread.
        new Thread(() -> {
            try (InputStream input = getContext().getContentResolver().openInputStream(uri)) {
                if (input == null) throw new IOException("Could not read the selected archive.");
                call.resolve(installArchive(input));
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Could not install this Stockfish archive." : e.getMessage(), e);
            }
        }, "OpenChess-Engine-Install").start();    private JSObject installArchive(InputStream input) throws Exception {
        String id = UUID.randomUUID().toString();
        File folder = new File(getContext().getFilesDir(), "engines/" + id);
        if (!folder.mkdirs() && !folder.isDirectory()) throw new IOException("Could not create engine folder.");
        File binary = new File(folder, "stockfish");
        try {
            extractArm64Engine(input, binary);
            if (!binary.setExecutable(true, true) || !binary.setReadable(true, true) || !binary.setWritable(false, false)) {
                throw new IOException("Android could not secure the installed engine executable.");
            }
            JSObject out = new JSObject();
            out.put("id", id);
            out.put("name", "Stockfish (Android ARM64)");
            out.put("abi", "arm64-v8a");
            return out;
        } catch (Exception installError) {
            deleteTree(folder);
            throw installError;
        }
    }

    /** Downloads only the exact official Stockfish 19 ARM64 archive, without passing its bytes through JS. */
    @PluginMethod
    public void installOfficialStockfish(PluginCall call) {
        new Thread(() -> {
            HttpURLConnection connection = null;
            try {
                URL url = new URL("https://github.com/official-stockfish/Stockfish/releases/latest/download/stockfish-android-arm64-universal.tar.gz");
                connection = (HttpURLConnection) url.openConnection();
                connection.setInstanceFollowRedirects(true);
                connection.setConnectTimeout(20000);
                connection.setReadTimeout(60000);
                connection.setRequestProperty("User-Agent", "OpenChess Android");
                int status = connection.getResponseCode();
                if (status < 200 || status >= 300) throw new IOException("Stockfish download failed (HTTP " + status + ").");
                String finalHost = connection.getURL().getHost();
                if (!"github.com".equalsIgnoreCase(finalHost) && !"release-assets.githubusercontent.com".equalsIgnoreCase(finalHost)) {
                    throw new IOException("The Stockfish download redirected to an unexpected host.");
                }
                long length = connection.getContentLengthLong();
                if (length > 150L * 1024L * 1024L) throw new IOException("The Stockfish archive exceeds the download size limit.");
                try (InputStream input = connection.getInputStream()) {
                    call.resolve(installArchive(input));
                }
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Could not download the official Stockfish archive." : e.getMessage(), e);
            } finally {
                if (connection != null) connection.disconnect();
            }
        }, "OpenChess-Stockfish-Download").start();
    }


