package com.saathi.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.junit.Test;

public class EndedSharesTest {
    /** Stands in for SharedPreferences; keeps a copy so a second EndedShares on it behaves like a restarted process. */
    private static final class MemoryStore implements EndedShares.Store {
        Set<String> saved = new HashSet<>();

        @Override
        public Set<String> load() {
            return new HashSet<>(saved);
        }

        @Override
        public void save(Set<String> ids) {
            saved = new HashSet<>(ids);
        }
    }

    @Test
    public void anAddedIdIsRememberedAcrossProcessDeath() {
        MemoryStore store = new MemoryStore();
        new EndedShares(store).add("s1");
        assertTrue(new EndedShares(store).contains("s1"));
        assertFalse(new EndedShares(store).contains("s2"));
    }

    @Test
    public void splitSeparatesEndedSharesFromLiveOnes() {
        EndedShares ended = new EndedShares(new MemoryStore());
        ended.add("old");
        List<LiveShares.Share> live = new ArrayList<>();
        List<LiveShares.Share> toEnd = new ArrayList<>();
        ended.split(java.util.Arrays.asList(new LiveShares.Share("old", "k1", 9), new LiveShares.Share("new", "k2", 9)), live, toEnd);
        assertEquals(1, live.size());
        assertEquals("new", live.get(0).id);
        assertEquals(1, toEnd.size());
        assertEquals("old", toEnd.get(0).id);
    }

    @Test
    public void splitKeepsIdsJsStillPassesEvenAfterAnEndSucceeded() {
        MemoryStore store = new MemoryStore();
        EndedShares ended = new EndedShares(store);
        ended.add("old");
        for (int i = 0; i < 2; i++) { // two app opens: the id is never forgotten just because /end worked
            List<LiveShares.Share> live = new ArrayList<>();
            List<LiveShares.Share> toEnd = new ArrayList<>();
            ended.split(java.util.Arrays.asList(new LiveShares.Share("old", "k1", 9)), live, toEnd);
            assertTrue(live.isEmpty());
            assertEquals(1, toEnd.size());
        }
    }

    @Test
    public void splitDropsSavedIdsJsNoLongerPasses() {
        MemoryStore store = new MemoryStore();
        EndedShares ended = new EndedShares(store);
        ended.add("gone");
        ended.add("kept");
        ended.split(java.util.Arrays.asList(new LiveShares.Share("kept", "k", 9)), new ArrayList<>(), new ArrayList<>());
        assertFalse(new EndedShares(store).contains("gone"));
        assertTrue(new EndedShares(store).contains("kept"));
    }
}
