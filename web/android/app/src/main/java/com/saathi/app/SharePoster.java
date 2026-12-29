package com.saathi.app;

import java.io.IOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Locale;

/** Posts to the share routes with the per-share device key. It never logs, because the URL, body and key are private. */
final class SharePoster {

    private static final int TIMEOUT_MS = 10_000;
    /** The API rejects an accuracy above 10 km. */
    private static final double MAX_ACCURACY_M = 10_000;

    /** Sends one point. Returns the HTTP status, or -1 when the request failed before any answer (no network, timeout). */
    static int postPoint(String apiUrl, LiveShares.Share share, double lat, double lng, double accuracyM, long atMs) {
        return post(apiUrl, share, "points", pointJson(lat, lng, accuracyM, atMs));
    }

    /** Tells the server this share is over (the Stop button in the notification). */
    static int postEnd(String apiUrl, LiveShares.Share share) {
        return post(apiUrl, share, "end", null);
    }

    static String pointJson(double lat, double lng, double accuracyM, long atMs) {
        return String.format(Locale.ROOT, "{\"lat\":%.6f,\"lng\":%.6f,\"accuracyM\":%.1f,\"at\":\"%s\"}", lat, lng, Math.min(accuracyM, MAX_ACCURACY_M), Instant.ofEpochMilli(atMs));
    }

    private static int post(String apiUrl, LiveShares.Share share, String action, String json) {
        HttpURLConnection conn = null;
        try {
            String base = apiUrl.endsWith("/") ? apiUrl.substring(0, apiUrl.length() - 1) : apiUrl;
            conn = (HttpURLConnection) new URL(base + "/location-shares/" + URLEncoder.encode(share.id, "UTF-8") + "/" + action).openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(TIMEOUT_MS);
            conn.setReadTimeout(TIMEOUT_MS);
            conn.setRequestProperty("X-Share-Key", share.key);
            byte[] body = json == null ? new byte[0] : json.getBytes(StandardCharsets.UTF_8);
            if (json != null) conn.setRequestProperty("Content-Type", "application/json");
            conn.setFixedLengthStreamingMode(body.length);
            conn.setDoOutput(true);
            try (OutputStream out = conn.getOutputStream()) {
                out.write(body);
            }
            return conn.getResponseCode();
        } catch (IOException | RuntimeException e) {
            return -1;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private SharePoster() {}
}
