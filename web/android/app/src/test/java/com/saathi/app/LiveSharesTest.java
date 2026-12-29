package com.saathi.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import org.junit.Test;

public class LiveSharesTest {
    private static LiveShares.Share share(String id, long expiresAtMs) {
        return new LiveShares.Share(id, "key-" + id, expiresAtMs);
    }

    @Test
    public void replaceKeepsOnlyUnexpiredShares() {
        LiveShares shares = new LiveShares();
        shares.replace(Arrays.asList(share("a", 5_000), share("b", 500)), 1_000);
        assertEquals(1, shares.active(1_000).size());
        assertEquals("a", shares.active(1_000).get(0).id);
    }

    @Test
    public void replaceDropsSharesNotInTheNewList() {
        LiveShares shares = new LiveShares();
        shares.replace(Arrays.asList(share("a", 5_000), share("b", 5_000)), 0);
        shares.replace(Arrays.asList(share("b", 5_000)), 0);
        assertEquals(1, shares.active(0).size());
        assertEquals("b", shares.active(0).get(0).id);
    }

    @Test
    public void activeRemovesSharesAtTheirExpiry() {
        LiveShares shares = new LiveShares();
        shares.replace(Arrays.asList(share("a", 2_000), share("b", 9_000)), 0);
        assertEquals(2, shares.active(1_999).size());
        assertEquals(1, shares.active(2_000).size());
        assertEquals(Long.MAX_VALUE, new LiveShares().nextExpiryMs());
    }

    @Test
    public void nextExpiryIsTheEarliest() {
        LiveShares shares = new LiveShares();
        shares.replace(Arrays.asList(share("a", 9_000), share("b", 3_000)), 0);
        assertEquals(3_000, shares.nextExpiryMs());
        shares.drop("b");
        assertEquals(9_000, shares.nextExpiryMs());
        shares.drop("a");
        assertTrue(shares.active(0).isEmpty());
    }

    @Test
    public void serverEndedShareIs401404410Only() {
        assertTrue(LiveShares.serverEndedShare(401));
        assertTrue(LiveShares.serverEndedShare(404));
        assertTrue(LiveShares.serverEndedShare(410));
        assertFalse(LiveShares.serverEndedShare(204));
        assertFalse(LiveShares.serverEndedShare(429));
        assertFalse(LiveShares.serverEndedShare(500));
        assertFalse(LiveShares.serverEndedShare(-1));
    }
}
