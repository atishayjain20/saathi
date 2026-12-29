package com.saathi.app;

/** Decides which GPS fixes to send: the first one, then one after 50 m of movement or 2 minutes, whichever comes first. */
final class PointThrottle {

    static final double MIN_METERS = 50;
    static final long MAX_GAP_MS = 120_000;

    private boolean hasSent;
    private double lastLat;
    private double lastLng;
    private long lastSentMs;

    /** Returns true when this fix should be sent, and remembers it as the last sent point. */
    boolean shouldSend(double lat, double lng, long nowMs) {
        if (hasSent && nowMs - lastSentMs < MAX_GAP_MS && distanceMeters(lastLat, lastLng, lat, lng) < MIN_METERS) {
            return false;
        }
        hasSent = true;
        lastLat = lat;
        lastLng = lng;
        lastSentMs = nowMs;
        return true;
    }

    /** The next fix is sent at once (used when the share list changes). */
    void reset() {
        hasSent = false;
    }

    /** Haversine distance. Android's Location class is not available in JVM tests. */
    static double distanceMeters(double lat1, double lng1, double lat2, double lng2) {
        double r = 6_371_000;
        double dLat = Math.toRadians(lat2 - lat1);
        double dLng = Math.toRadians(lng2 - lng1);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return 2 * r * Math.asin(Math.min(1, Math.sqrt(a)));
    }
}
