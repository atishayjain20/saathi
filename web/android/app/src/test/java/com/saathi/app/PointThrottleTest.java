package com.saathi.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class PointThrottleTest {
    // 0.001 degrees of latitude is about 111 m; 0.0002 is about 22 m.
    private static final double LAT = 12.9716;
    private static final double LNG = 77.5946;

    @Test
    public void sendsTheFirstFix() {
        assertTrue(new PointThrottle().shouldSend(LAT, LNG, 1_000));
    }

    @Test
    public void skipsAFixThatMovedLessThan50mWithinTwoMinutes() {
        PointThrottle t = new PointThrottle();
        t.shouldSend(LAT, LNG, 0);
        assertFalse(t.shouldSend(LAT + 0.0002, LNG, 30_000));
    }

    @Test
    public void sendsAfterMoving50mOrMore() {
        PointThrottle t = new PointThrottle();
        t.shouldSend(LAT, LNG, 0);
        assertTrue(t.shouldSend(LAT + 0.001, LNG, 30_000));
    }

    @Test
    public void sendsAfterTwoMinutesEvenWhenStanding() {
        PointThrottle t = new PointThrottle();
        t.shouldSend(LAT, LNG, 0);
        assertFalse(t.shouldSend(LAT, LNG, 119_999));
        assertTrue(t.shouldSend(LAT, LNG, 120_000));
    }

    @Test
    public void distanceIsMeasuredFromTheLastSentPointNotTheLastFix() {
        PointThrottle t = new PointThrottle();
        t.shouldSend(LAT, LNG, 0);
        assertFalse(t.shouldSend(LAT + 0.0003, LNG, 15_000)); // about 33 m, skipped
        assertTrue(t.shouldSend(LAT + 0.0006, LNG, 30_000)); // about 67 m from the sent point
    }

    @Test
    public void resetSendsTheNextFixAtOnce() {
        PointThrottle t = new PointThrottle();
        t.shouldSend(LAT, LNG, 0);
        t.reset();
        assertTrue(t.shouldSend(LAT, LNG, 1_000));
    }

    @Test
    public void distanceMatchesKnownValue() {
        assertEquals(111_195, PointThrottle.distanceMeters(0, 0, 1, 0), 200);
    }
}
