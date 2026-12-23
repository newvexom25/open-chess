package com.openchess.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.zip.GZIPInputStream;

/** Installs and runs trusted Android ARM64 UCI engines from a .tar.gz archive. */
@CapacitorPlugin(name = "NativeEngine")
public class NativeEnginePlugin extends Plugin {
    private static final long MAX_BINARY = 180L * 1024L * 1024L;
    private static final long MAX_UNPACKED = 256L * 1024L * 1024L;
    private static final String OFFICIAL_URL = "https://github.com/official-stockfish/Stockfish/releases/latest/download/stockfish-android-arm64-universal.tar.gz";
    private final Map<String, Process> processes = new ConcurrentHashMap<>();
    private final Map<String, BufferedWriter> writers = new ConcurrentHashMap<>();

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
        new Thread(() -> {
            try (InputStream raw = getContext().getContentResolver().openInputStream(uri)) {
                if (raw == null) throw new IOException("Could not read the selected archive.");
                call.resolve(installArchive(new LimitedInputStream(raw, 150L * 1024L * 1024L)));
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Could not install this Stockfish archive." : e.getMessage(), e);
            }
        }, "OpenChess-Engine-Install").start();
    }

    /** Download the exact official Stockfish Android ARM64 archive without moving its bytes through JS. */
    @PluginMethod
    public void installOfficialStockfish(PluginCall call) {
        new Thread(() -> {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(OFFICIAL_URL).openConnection();
                connection.setInstanceFollowRedirects(true);
                connection.setConnectTimeout(20000);
                connection.setReadTimeout(60000);
                connection.setRequestProperty("User-Agent", "OpenChess Android");
                int status = connection.getResponseCode();
                if (status < 200 || status >= 300) throw new IOException("Stockfish download failed (HTTP " + status + ").");
                String host = connection.getURL().getHost();
                if (!"github.com".equalsIgnoreCase(host) && !"release-assets.githubusercontent.com".equalsIgnoreCase(host)) {
                    throw new IOException("The Stockfish download redirected to an unexpected host.");
                }
                long length = connection.getContentLengthLong();
                if (length > 150L * 1024L * 1024L) throw new IOException("The Stockfish archive exceeds the download size limit.");
                try (InputStream input = new LimitedInputStream(connection.getInputStream(), 150L * 1024L * 1024L)) {
                    call.resolve(installArchive(input));
                }
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Could not download the official Stockfish archive." : e.getMessage(), e);
            } finally {
                if (connection != null) connection.disconnect();
            }
        }, "OpenChess-Stockfish-Download").start();
    }

    private JSObject installArchive(InputStream input) throws Exception {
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
        } catch (Exception e) {
            deleteTree(folder);
            throw e;
        }
    }

    private void extractArm64Engine(InputStream source, File destination) throws IOException {
        boolean arm64 = false;
        for (String abi : Build.SUPPORTED_ABIS) if ("arm64-v8a".equals(abi)) arm64 = true;
        if (!arm64 || !android.os.Process.is64Bit()) {
            throw new IOException("This Stockfish package requires the app to run as a 64-bit ARM process (arm64-v8a).");
        }
        if (Build.VERSION.SDK_INT < 29) {
            throw new IOException("This official Stockfish Android build requires Android 10 or newer.");
        }
        try (InputStream gzip = new GZIPInputStream(new BufferedInputStream(source));
             InputStream tar = new LimitedInputStream(gzip, MAX_UNPACKED)) {
            byte[] header = new byte[512];
            while (true) {
                readFullyOrEof(tar, header);
                if (allZero(header)) break;
                long size = parseOctal(header, 124, 12);
                int type = header[156] & 0xff;
                if (size < 0 || size > MAX_BINARY) throw new IOException("Archive entry is too large or invalid.");
                if (type == 0 || type == '0') {
                    File candidate = File.createTempFile("engine-entry-", ".bin", getContext().getCacheDir());
                    boolean found = false;
                    try (FileOutputStream out = new FileOutputStream(candidate)) {
                        byte[] buffer = new byte[32768];
                        byte[] first = new byte[4];
                        int firstCount = 0;
                        long remaining = size;
                        while (remaining > 0) {
                            int count = tar.read(buffer, 0, (int)Math.min(buffer.length, remaining));
                            if (count < 0) throw new EOFException("Truncated engine archive.");
                            if (firstCount < 4) {
                                int copy = Math.min(4 - firstCount, count);
                                System.arraycopy(buffer, 0, first, firstCount, copy);
                                firstCount += copy;
                            }
                            out.write(buffer, 0, count);
                            remaining -= count;
                        }
                        found = firstCount == 4 && first[0] == 0x7f && first[1] == 'E' && first[2] == 'L' && first[3] == 'F';
                    }
                    skipFully(tar, (512 - (size % 512)) % 512);
                    if (found) {
                        try (RandomAccessFile elf = new RandomAccessFile(candidate, "r")) {
                            elf.seek(4);
                            int elfClass = elf.readUnsignedByte();
                            int dataEncoding = elf.readUnsignedByte();
                            elf.seek(18);
                            int machine = elf.readUnsignedByte() | (elf.readUnsignedByte() << 8);
                            if (elfClass != 2 || dataEncoding != 1 || machine != 183) {
                                throw new IOException("The archive contains an executable, but it is not a 64-bit ARM (AArch64) engine.");
                            }
                        }
                        // Consume the rest of the gzip stream so its CRC/trailer is verified too.
                        byte[] drain = new byte[32768];
                        while (tar.read(drain) != -1) { /* verify archive trailer */ }
                        try (InputStream in = new FileInputStream(candidate); FileOutputStream out = new FileOutputStream(destination)) {
                            byte[] buffer = new byte[32768];
                            int count;
                            while ((count = in.read(buffer)) != -1) out.write(buffer, 0, count);
                            out.getFD().sync();
                        } finally {
                            candidate.delete();
                        }
                        return;
                    }
                    candidate.delete();
                } else {
                    skipFully(tar, size);
                    skipFully(tar, (512 - (size % 512)) % 512);
                }
            }
        } catch (EOFException e) {
            throw new IOException("The selected file is not a complete .tar.gz Stockfish archive.", e);
        }
        throw new IOException("No native Stockfish executable was found inside this archive.");
    }

    private static void readFullyOrEof(InputStream in, byte[] bytes) throws IOException {
        int offset = 0;
        while (offset < bytes.length) {
            int count = in.read(bytes, offset, bytes.length - offset);
            if (count < 0) {
                if (offset == 0) throw new EOFException();
                throw new EOFException("Truncated tar header.");
            }
            offset += count;
        }
    }

    private static boolean allZero(byte[] bytes) {
        for (byte value : bytes) if (value != 0) return false;
        return true;
    }

    private static String cString(byte[] bytes, int offset, int length) {
        int end = offset;
        while (end < offset + length && bytes[end] != 0) end++;
        return new String(bytes, offset, end - offset, StandardCharsets.UTF_8);
    }

    private static long parseOctal(byte[] bytes, int offset, int length) throws IOException {
        String value = cString(bytes, offset, length).trim();
        if (value.isEmpty()) return 0;
        try { return Long.parseLong(value, 8); }
        catch (NumberFormatException e) { throw new IOException("Invalid tar entry size.", e); }
    }

    private static void skipFully(InputStream in, long amount) throws IOException {
        while (amount > 0) {
            long skipped = in.skip(amount);
            if (skipped <= 0) {
                if (in.read() < 0) throw new EOFException("Truncated tar archive.");
                skipped = 1;
            }
            amount -= skipped;
        }
    }

    private static final class LimitedInputStream extends FilterInputStream {
        private long remaining;
        LimitedInputStream(InputStream input, long limit) { super(input); remaining = limit; }
        @Override public int read() throws IOException {
            if (remaining <= 0) throw new IOException("The archive exceeds the extraction safety limit.");
            int value = super.read();
            if (value >= 0) remaining--;
            return value;
        }
        @Override public int read(byte[] bytes, int offset, int length) throws IOException {
            if (length == 0) return 0;
            if (remaining <= 0) throw new IOException("The archive exceeds the extraction safety limit.");
            int count = super.read(bytes, offset, (int)Math.min(length, remaining));
            if (count > 0) remaining -= count;
            return count;
        }
        @Override public long skip(long amount) throws IOException {
            if (amount <= 0) return 0;
            long allowed = Math.min(amount, remaining);
            long skipped = super.skip(allowed);
            remaining -= skipped;
            return skipped;
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        String id = call.getString("id"); // unique process/session id
        String engineId = call.getString("engineId", id); // installed binary id
        if (id == null || !id.matches("[a-fA-F0-9-]{36}") || engineId == null || !engineId.matches("[a-fA-F0-9-]{36}")) {
            call.reject("Invalid engine or process id."); return;
        }
        try {
            stopInternal(id);
            File binary = new File(new File(getContext().getFilesDir(), "engines/" + engineId), "stockfish");
            if (!binary.isFile() || !binary.canExecute()) throw new IOException("Installed engine is missing or not executable.");
            Process process = new ProcessBuilder(binary.getAbsolutePath()).directory(binary.getParentFile()).start();
            processes.put(id, process);
            writers.put(id, new BufferedWriter(new OutputStreamWriter(process.getOutputStream(), StandardCharsets.UTF_8)));
            Thread stderrReader = new Thread(() -> {
                try (BufferedReader err = new BufferedReader(new InputStreamReader(process.getErrorStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = err.readLine()) != null) {
                        JSObject event = new JSObject();
                        event.put("id", id);
                        event.put("line", "stderr: " + line);
                        notifyListeners("line", event);
                    }
                } catch (Exception ignored) {}
            }, "OpenChess-UCI-stderr-" + id);
            stderrReader.setDaemon(true);
            stderrReader.start();
            Thread reader = new Thread(() -> {
                try (BufferedReader in = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = in.readLine()) != null) {
                        JSObject event = new JSObject();
                        event.put("id", id);
                        event.put("line", line);
                        notifyListeners("line", event);
                    }
                } catch (Exception ignored) {}
                JSObject event = new JSObject();
                event.put("id", id);
                event.put("exit", true);
                notifyListeners("line", event);
                processes.remove(id, process);
                writers.remove(id);
            }, "OpenChess-UCI-" + id);
            reader.setDaemon(true);
            reader.start();
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not start Stockfish: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void send(PluginCall call) {
        String id = call.getString("id");
        String command = call.getString("command");
        try {
            BufferedWriter writer = writers.get(id);
            if (writer == null || command == null || command.indexOf('\n') >= 0 || command.indexOf('\r') >= 0) {
                throw new IOException("Engine is not running or command is invalid.");
            }
            writer.write(command);
            writer.newLine();
            writer.flush();
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage(), e);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopInternal(call.getString("id"));
        call.resolve();
    }

    private void stopInternal(String id) {
        if (id == null) return;
        BufferedWriter writer = writers.remove(id);
        try {
            if (writer != null) {
                writer.write("quit");
                writer.newLine();
                writer.flush();
                writer.close();
            }
        } catch (Exception ignored) {}
        Process process = processes.remove(id);
        if (process != null) {
            try { Thread.sleep(400); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            try { process.exitValue(); } catch (IllegalThreadStateException stillRunning) { process.destroy(); }
            try { process.waitFor(); } catch (InterruptedException e) { Thread.currentThread().interrupt(); process.destroy(); }
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String id = call.getString("id");
        stopInternal(id);
        if (id != null && id.matches("[a-fA-F0-9-]{36}")) {
            deleteTree(new File(getContext().getFilesDir(), "engines/" + id));
        }
        call.resolve();
    }

    private static void deleteTree(File file) {
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) for (File child : children) deleteTree(child);
        }
        file.delete();
    }
}
