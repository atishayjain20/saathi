package com.saathi.app;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** The shares the service posts to. Thread-safe: the plugin, the main thread and the HTTP thread all touch it. Memory only, so a dead process never resumes sharing. */
final class LiveShares {

    static final class Share {
        final String id;
        final String key;
        final long expiresAtMs;

        Share(String id, String key, long expiresAtMs) {
            this.id = id;
            this.key = key;
            this.expiresAtMs = expiresAtMs;
        }
    }

    private final Map<String, Share> shares = new LinkedHashMap<>();

    /** Replaces the whole list. Shares that are already expired are not kept. */
    synchronized void replace(List<Share> next, long nowMs) {
        shares.clear();
        for (Share s : next) {
            if (s.expiresAtMs > nowMs) shares.put(s.id, s);
        }
    }

    /** Drops expired shares and returns the ones still active. */
    synchronized List<Share> active(long nowMs) {
        shares.values().removeIf(s -> s.expiresAtMs <= nowMs);
        return new ArrayList<>(shares.values());
    }

    synchronized void drop(String id) {
        shares.remove(id);
    }

    synchronized void clear() {
        shares.clear();
    }

    /** The earliest expiry, or Long.MAX_VALUE when there are no shares. */
    synchronized long nextExpiryMs() {
        long next = Long.MAX_VALUE;
        for (Share s : shares.values()) next = Math.min(next, s.expiresAtMs);
        return next;
    }

    /** 401, 404 and 410 mean the server no longer accepts this share, so stop posting to it. Any other result is kept for the next point. */
    static boolean serverEndedShare(int httpCode) {
        return httpCode == 401 || httpCode == 404 || httpCode == 410;
    }
}
