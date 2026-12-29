package com.saathi.app;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Ids of shares the user ended with the notification's Stop button. Only ids are saved (never keys), and they survive process death.
 * Once an id is here, start() never posts to that share again, and re-sends POST /end with the key JS passes while JS still lists the share.
 * An id is dropped only when JS stops passing it, so a stale local list cannot restart a share the user already stopped.
 */
final class EndedShares {

    interface Store {
        Set<String> load();

        void save(Set<String> ids);
    }

    private final Store store;

    EndedShares(Store store) {
        this.store = store;
    }

    private static EndedShares instance;

    static synchronized EndedShares get(Context context) {
        if (instance == null) {
            SharedPreferences prefs = context.getApplicationContext().getSharedPreferences("live_location_ended", Context.MODE_PRIVATE);
            instance = new EndedShares(new Store() {
                @Override
                public Set<String> load() {
                    return new HashSet<>(prefs.getStringSet("ids", new HashSet<>()));
                }

                @Override
                public void save(Set<String> ids) {
                    prefs.edit().putStringSet("ids", ids).commit(); // synchronous: the process may be killed right after Stop
                }
            });
        }
        return instance;
    }

    synchronized void add(String id) {
        Set<String> ids = store.load();
        if (ids.add(id)) store.save(ids);
    }

    synchronized boolean contains(String id) {
        return store.load().contains(id);
    }

    /** Sorts the shares JS passed in: ended ones go to {@code toEnd}, the rest to {@code live}. Saved ids JS no longer passes are forgotten. */
    synchronized void split(List<LiveShares.Share> shares, List<LiveShares.Share> live, List<LiveShares.Share> toEnd) {
        Set<String> ids = store.load();
        Set<String> stillListed = new HashSet<>();
        for (LiveShares.Share s : shares) {
            if (ids.contains(s.id)) {
                toEnd.add(s);
                stillListed.add(s.id);
            } else {
                live.add(s);
            }
        }
        if (!stillListed.equals(ids)) store.save(stillListed);
    }
}
