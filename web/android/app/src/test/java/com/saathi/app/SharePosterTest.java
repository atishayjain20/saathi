package com.saathi.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** Runs against a tiny one-request-at-a-time HTTP server on a socket (android.jar has no com.sun.net.httpserver). */
public class SharePosterTest {
    private ServerSocket server;
    private Thread serverThread;
    private final AtomicReference<String> seenRequestLine = new AtomicReference<>();
    private final AtomicReference<String> seenKey = new AtomicReference<>();
    private final AtomicReference<String> seenBody = new AtomicReference<>();
    private volatile int answer = 204;

    @Before
    public void startServer() throws Exception {
        server = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"));
        serverThread = new Thread(() -> {
            while (!server.isClosed()) {
                try (Socket c = server.accept()) {
                    serve(c);
                } catch (Exception ignored) {
                    // closed by the test
                }
            }
        });
        serverThread.start();
    }

    private void serve(Socket c) throws Exception {
        InputStream in = c.getInputStream();
        ByteArrayOutputStream head = new ByteArrayOutputStream();
        int b;
        while (!head.toString("UTF-8").endsWith("\r\n\r\n") && (b = in.read()) != -1) head.write(b);
        String[] lines = head.toString("UTF-8").split("\r\n");
        seenRequestLine.set(lines[0]);
        int length = 0;
        for (String line : lines) {
            if (line.toLowerCase().startsWith("x-share-key:")) seenKey.set(line.substring(12).trim());
            if (line.toLowerCase().startsWith("content-length:")) length = Integer.parseInt(line.substring(15).trim());
        }
        seenBody.set(new String(in.readNBytes(length), StandardCharsets.UTF_8));
        OutputStream out = c.getOutputStream();
        out.write(("HTTP/1.1 " + answer + " X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        out.flush();
    }

    @After
    public void stopServer() throws Exception {
        server.close();
        serverThread.join(2_000);
    }

    private String apiUrl() {
        return "http://127.0.0.1:" + server.getLocalPort() + "/";
    }

    @Test
    public void postsAPointToTheShareWithTheDeviceKey() {
        int code = SharePoster.postPoint(apiUrl(), new LiveShares.Share("s1", "secret", 0), 12.9716, 77.5946, 20.4, 1_700_000_000_000L);
        assertEquals(204, code);
        assertEquals("POST /location-shares/s1/points HTTP/1.1", seenRequestLine.get());
        assertEquals("secret", seenKey.get());
        assertEquals("{\"lat\":12.971600,\"lng\":77.594600,\"accuracyM\":20.4,\"at\":\"2023-11-14T22:13:20Z\"}", seenBody.get());
    }

    @Test
    public void endUsesTheEndRouteWithNoBody() {
        assertEquals(204, SharePoster.postEnd(apiUrl(), new LiveShares.Share("s1", "secret", 0)));
        assertEquals("POST /location-shares/s1/end HTTP/1.1", seenRequestLine.get());
        assertEquals("secret", seenKey.get());
        assertEquals("", seenBody.get());
    }

    @Test
    public void returnsTheServerStatus() {
        answer = 410;
        assertEquals(410, SharePoster.postPoint(apiUrl(), new LiveShares.Share("s1", "k", 0), 1, 2, 3, 0));
    }

    @Test
    public void returnsMinusOneWhenTheServerIsUnreachable() throws Exception {
        server.close();
        assertEquals(-1, SharePoster.postPoint(apiUrl(), new LiveShares.Share("s1", "k", 0), 1, 2, 3, 0));
    }

    @Test
    public void accuracyIsCappedAtTenKilometresBecauseTheApiRejectsMore() {
        assertTrue(SharePoster.pointJson(1, 2, 50_000, 0).contains("\"accuracyM\":10000.0"));
    }

    @Test
    public void pointJsonUsesDotDecimalsWhateverTheLocale() {
        java.util.Locale old = java.util.Locale.getDefault();
        java.util.Locale.setDefault(java.util.Locale.GERMANY);
        try {
            assertTrue(SharePoster.pointJson(1.5, 2.5, 3, 0).contains("\"lat\":1.500000"));
        } finally {
            java.util.Locale.setDefault(old);
        }
    }
}
