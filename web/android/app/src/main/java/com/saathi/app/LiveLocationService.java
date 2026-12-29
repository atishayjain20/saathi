package com.saathi.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Foreground service (type location) that posts the phone's position to each active share.
 * It is started from the visible app only, never has ACCESS_BACKGROUND_LOCATION, and is START_NOT_STICKY:
 * after a force stop or an OEM kill it stays dead, because a background restart could not read the location.
 * Never log coordinates or share keys here.
 */
public class LiveLocationService extends Service {

    static final String ACTION_STOP = "com.saathi.app.LIVE_LOCATION_STOP";
    static final String EXTRA_API_URL = "apiUrl";
    static final String EXTRA_TITLE = "title";
    static final String EXTRA_TEXT = "text";
    /** The shares to post to. The plugin fills it before starting the service. */
    static final LiveShares SHARES = new LiveShares();
    /** True while a service instance exists, so the plugin knows whether there is anything to stop. */
    static volatile boolean running;

    private static final String TAG = "LiveLocation";
    private static final String CHANNEL_ID = "live_location";
    private static final int NOTIFICATION_ID = 7301;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final PointThrottle throttle = new PointThrottle();
    // One thread, in order. No queue of old points: a point that fails is dropped, and the next fix replaces it.
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private FusedLocationProviderClient fused;
    private boolean updatesOn;
    private volatile String apiUrl = "";

    private final Runnable expiryCheck = this::onExpiry;

    private final LocationCallback callback = new LocationCallback() {
        @Override
        public void onLocationResult(@NonNull LocationResult result) {
            Location fix = result.getLastLocation();
            if (fix != null) onFix(fix);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        fused = LocationServices.getFusedLocationProviderClient(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            endAllAndStop();
            return START_NOT_STICKY;
        }
        if (intent != null && intent.getStringExtra(EXTRA_API_URL) != null) apiUrl = intent.getStringExtra(EXTRA_API_URL);
        String title = intent == null ? null : intent.getStringExtra(EXTRA_TITLE);
        String text = intent == null ? null : intent.getStringExtra(EXTRA_TEXT);
        // Must run first: startForegroundService() requires a startForeground() call within seconds.
        if (!enterForeground(title, text)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (SHARES.active(System.currentTimeMillis()).isEmpty() || !startUpdates()) {
            stopForegroundAndSelf();
            return START_NOT_STICKY;
        }
        throttle.reset();
        scheduleExpiry();
        return START_NOT_STICKY;
    }

    private boolean enterForeground(String title, String text) {
        try {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(title, text), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            return true;
        } catch (RuntimeException e) {
            // SecurityException (no location permission) or ForegroundServiceStartNotAllowedException (app not visible).
            Log.w(TAG, "Cannot start foreground service: " + e.getClass().getSimpleName());
            return false;
        }
    }

    private boolean startUpdates() {
        if (updatesOn) return true;
        LocationRequest request = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 30_000).setMinUpdateIntervalMillis(15_000).build();
        try {
            fused.requestLocationUpdates(request, callback, Looper.getMainLooper());
            updatesOn = true;
        } catch (SecurityException e) {
            Log.w(TAG, "Location permission missing");
        }
        return updatesOn;
    }

    private void onFix(Location fix) {
        long now = System.currentTimeMillis();
        List<LiveShares.Share> active = SHARES.active(now);
        if (active.isEmpty()) {
            stopForegroundAndSelf();
            return;
        }
        if (!throttle.shouldSend(fix.getLatitude(), fix.getLongitude(), now)) return;
        double lat = fix.getLatitude();
        double lng = fix.getLongitude();
        double accuracy = fix.hasAccuracy() ? fix.getAccuracy() : 0;
        long fixTime = fix.getTime();
        String url = apiUrl;
        network.execute(() -> {
            for (LiveShares.Share share : active) {
                if (LiveShares.serverEndedShare(SharePoster.postPoint(url, share, lat, lng, accuracy, fixTime))) SHARES.drop(share.id);
            }
            main.post(() -> {
                if (running && SHARES.active(System.currentTimeMillis()).isEmpty()) stopForegroundAndSelf();
            });
        });
    }

    /** Stops the service at the moment the earliest share expires. Every fix also checks expiry, so a late timer only delays the stop. */
    private void scheduleExpiry() {
        main.removeCallbacks(expiryCheck);
        long next = SHARES.nextExpiryMs();
        if (next != Long.MAX_VALUE) main.postDelayed(expiryCheck, Math.max(0, next - System.currentTimeMillis()));
    }

    private void onExpiry() {
        if (SHARES.active(System.currentTimeMillis()).isEmpty()) stopForegroundAndSelf();
        else scheduleExpiry();
    }

    /**
     * The Stop button. The user's intent is final, so: remember the ids on disk first (so this phone never posts to them again,
     * even if /end fails offline), take the notification down at once, then tell the server in the background.
     */
    private void endAllAndStop() {
        List<LiveShares.Share> shares = SHARES.active(System.currentTimeMillis());
        EndedShares ended = EndedShares.get(this);
        for (LiveShares.Share share : shares) ended.add(share.id);
        SHARES.clear();
        stopUpdates();
        main.removeCallbacksAndMessages(null);
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        String url = apiUrl;
        network.execute(() -> {
            for (LiveShares.Share share : shares) {
                SharePoster.postEnd(url, share); // a failure is retried by the next start(); the id stays saved either way
            }
            // A start() during the posts may have added new shares; do not stop those.
            main.post(() -> {
                if (running && SHARES.active(System.currentTimeMillis()).isEmpty()) stopSelf();
            });
        });
    }

    private void stopUpdates() {
        if (updatesOn) fused.removeLocationUpdates(callback);
        updatesOn = false;
    }

    private void stopForegroundAndSelf() {
        stopUpdates();
        main.removeCallbacksAndMessages(null);
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        stopUpdates();
        main.removeCallbacksAndMessages(null);
        network.shutdown(); // lets an in-flight "end" post finish
        running = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private Notification buildNotification(String title, String text) {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL_ID, getString(R.string.live_location_channel), NotificationManager.IMPORTANCE_LOW));
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent openApp = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Intent stop = new Intent(this, LiveLocationService.class).setAction(ACTION_STOP);
        PendingIntent stopIntent = PendingIntent.getService(this, 1, stop, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_saathi)
                .setContentTitle(title != null ? title : getString(R.string.live_location_title))
                .setContentText(text != null ? text : "")
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .setContentIntent(openApp)
                .addAction(0, getString(R.string.live_location_stop), stopIntent)
                .build();
    }

    static boolean hasLocationPermission(Context context) {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }
}
