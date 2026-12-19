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
import java.util.zip.GZIPInputStream;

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
            try {
                String id = UUID.randomUUID().toString();
                File folder = new File(getContext().getFilesDir(), "engines/" + id);
                if (!folder.mkdirs() && !folder.isDirectory()) throw new IOException("Could not create engine folder.");
                File binary = new File(folder, "stockfish");
                try {
                    try (InputStream input = getContext().getContentResolver().openInputStream(uri)) {
                        if (input == null) throw new IOException("Could not read the selected archive.");
                        extractArm64Engine(input, binary);
                    }
                    if (!binary.setExecutable(true, true) || !binary.setReadable(true, true) || !binary.setWritable(false, false)) {
                        throw new IOException("Android could not secure the installed engine executable.");
                    }
                } catch (Exception installError) {
                    deleteTree(folder);
                    throw installError;
                }
                JSObject out = new JSObject();
                out.put("id", id);
                out.put("name", "Stockfish (Android ARM64)");
                out.put("abi", "arm64-v8a");
                call.resolve(out);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Could not install this Stockfish archive." : e.getMessage(), e);
            }
        }, "OpenChess-Engine-Install").start();
    }

    private void extractArm64Engine(InputStream source, File destination) throws IOException {
        boolean arm64 = false;
        for (String abi : Build.SUPPORTED_ABIS) if ("arm64-v8a".equals(abi)) arm64 = true;
        if (!arm64) throw new IOException("This Stockfish package requires a 64-bit ARM Android device (arm64-v8a).");
        try (GZIPInputStream gzip = new GZIPInputStream(new BufferedInputStream(source))) {
            byte[] header = new byte[512];
            while (true) {
                readFullyOrEof(gzip, header);
                if (allZero(header)) break;
                String name = cString(header, 0, 100);
                String prefix = cString(header, 345, 155);
                if (!prefix.isEmpty()) name = prefix + "/" + name;
                long size = parseOctal(header, 124, 12);
                int type = header[156] & 0xff;
                if (size < 0 || size > MAX_BINARY) throw new IOException("Archive entry is too large or invalid.");
                if (type == 0 || type == '0') {
                    File candidate = File.createTempFile("engine-entry-", ".bin", getContext().getCacheDir());
                    boolean found = false;
                    try (FileOutputStream out = new FileOutputStream(candidate)) {
                        byte[] buffer = new byte[32768];
                        long remaining = size;
                        byte[] first = new byte[4];
                        int firstCount = 0;
                        while (remaining > 0) {
                            int count = gzip.read(buffer, 0, (int)Math.min(buffer.length, remaining));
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
                    skipFully(gzip, (512 - (size % 512)) % 512);
                    if (found) {
                        try (RandomAccessFile elf = new RandomAccessFile(candidate, "r")) {
                            if (elf.readUnsignedByte() != 0x7f || elf.readUnsignedByte() != 'E' || elf.readUnsignedByte() != 'L' || elf.readUnsignedByte() != 'F') throw new IOException("Invalid ELF engine.");
                            int elfClass = elf.readUnsignedByte();
                            elf.seek(5);
                            int dataEncoding = elf.readUnsignedByte();
                            elf.seek(18);
                            int machine = elf.readUnsignedByte() | (elf.readUnsignedByte() << 8);
                            if (elfClass != 2 || dataEncoding != 1 || machine != 183) throw new IOException("The archive contains an engine, but it is not a 64-bit ARM (AArch64) executable.");
                        }
                        if (!candidate.renameTo(destination)) {
                            try (InputStream in = new FileInputStream(candidate); OutputStream out = new FileOutputStream(destination)) {
                                byte[] buffer = new byte[32768]; int n; while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
                            }
                            candidate.delete();
                        }
                        return;
                    }
                    candidate.delete();
                } else {
                    skipFully(gzip, size);
                    skipFully(gzip, (512 - (size % 512)) % 512);
                }
            }
        } catch (EOFException e) {
            throw new IOException("The selected file is not a complete .tar.gz Stockfish archive.", e);
        }
        throw new IOException("No native Stockfish executable was found inside this archive.");
    }

    private static void readFullyOrEof(InputStream in, byte[] b) throws IOException {
        int offset = 0;
        while (offset < b.length) {
            int n = in.read(b, offset, b.length - offset);
            if (n < 0) { if (offset == 0) throw new EOFException(); throw new EOFException("Truncated tar header."); }
            offset += n;
        }
    }
    private static boolean allZero(byte[] b) { for (byte x : b) if (x != 0) return false; return true; }
    private static String cString(byte[] b, int off, int len) {
        int end = off; while (end < off + len && b[end] != 0) end++;
        return new String(b, off, end - off, StandardCharsets.UTF_8);
    }
    private static long parseOctal(byte[] b, int off, int len) throws IOException {
        String s = cString(b, off, len).trim();
        if (s.isEmpty()) return 0;
        try { return Long.parseLong(s.replace("\u0000", "").trim(), 8); }
        catch (NumberFormatException e) { throw new IOException("Invalid tar entry size.", e); }
    }
    private static void skipFully(InputStream in, long amount) throws IOException {
        while (amount > 0) {
            long n = in.skip(amount);
            if (n <= 0) { if (in.read() < 0) throw new EOFException("Truncated tar archive."); n = 1; }
            amount -= n;
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        String id = call.getString("id");
        if (id == null || !id.matches("[a-fA-F0-9-]{36}")) { call.reject("Invalid engine id."); return; }
        try {
            stopInternal(id);
            File binary = new File(new File(getContext().getFilesDir(), "engines/" + id), "stockfish");
            if (!binary.isFile() || !binary.canExecute()) throw new IOException("Installed engine is missing or not executable.");
            Process process = new ProcessBuilder(binary.getAbsolutePath()).directory(binary.getParentFile()).start();
            processes.put(id, process);
            writers.put(id, new BufferedWriter(new OutputStreamWriter(process.getOutputStream(), StandardCharsets.UTF_8)));
            // Drain stderr independently so diagnostics cannot fill the pipe and stall the UCI process.
            Thread stderrReader = new Thread(() -> {
                try (BufferedReader err = new BufferedReader(new InputStreamReader(process.getErrorStream(), StandardCharsets.UTF_8))) {
                    while (err.readLine() != null) { /* drained */ }
                } catch (Exception ignored) {}
            }, "OpenChess-UCI-stderr-" + id);
            stderrReader.setDaemon(true);
            stderrReader.start();
            Thread reader = new Thread(() -> {
                try (BufferedReader in = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = in.readLine()) != null) {
                        JSObject event = new JSObject(); event.put("id", id); event.put("line", line);
                        notifyListeners("line", event);
                    }
                } catch (Exception ignored) {}
                JSObject event = new JSObject(); event.put("id", id); event.put("exit", true);
                notifyListeners("line", event);
                processes.remove(id, process); writers.remove(id);
            }, "OpenChess-UCI-" + id);
            reader.setDaemon(true); readers.put(id, reader); reader.start();
            call.resolve();
        } catch (Exception e) { call.reject("Could not start Stockfish: " + e.getMessage(), e); }
    }

    @PluginMethod
    public void send(PluginCall call) {
        String id = call.getString("id"), command = call.getString("command");
        try {
            BufferedWriter writer = writers.get(id);
            if (writer == null || command == null || command.indexOf('\n') >= 0 || command.indexOf('\r') >= 0) throw new IOException("Engine is not running or command is invalid.");
            writer.write(command); writer.newLine(); writer.flush(); call.resolve();
        } catch (Exception e) { call.reject(e.getMessage(), e); }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        String id = call.getString("id");
        stopInternal(id);
        call.resolve();
    }

    private void stopInternal(String id) {
        if (id == null) return;
        BufferedWriter writer = writers.remove(id);
        try { if (writer != null) { writer.write("quit"); writer.newLine(); writer.flush(); writer.close(); } } catch (Exception ignored) {}
        Process process = processes.remove(id);
        if (process != null) {
            try { if (!process.waitFor(500, java.util.concurrent.TimeUnit.MILLISECONDS)) process.destroy(); } catch (InterruptedException e) { Thread.currentThread().interrupt(); process.destroy(); }
            if (process.isAlive()) process.destroyForcibly();
        }
        readers.remove(id);
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String id = call.getString("id");
        stopInternal(id);
        if (id != null && id.matches("[a-fA-F0-9-]{36}")) deleteTree(new File(getContext().getFilesDir(), "engines/" + id));
        call.resolve();
    }
    private static void deleteTree(File f) {
        if (f.isDirectory()) { File[] children = f.listFiles(); if (children != null) for (File c : children) deleteTree(c); }
        f.delete();
    }
}
