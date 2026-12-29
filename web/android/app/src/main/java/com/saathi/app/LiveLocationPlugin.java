package com.saathi.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.PermissionState;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/** Contract: web/src/native/liveLocation.ts. The foreground service does the work; this class only starts and stops it. */
@CapacitorPlugin(
    name = "LiveLocation",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class LiveLocationPlugin extends Plugin {

    private static final ExecutorService RETRY_ENDS = Executors.newSingleThreadExecutor();

    /** Location counts as granted when either precise or approximate is granted (Capacitor's default needs both). */
    @PluginMethod
    @PermissionCallback
    @Override
    public void checkPermissions(PluginCall call) {
        call.resolve(permissionResult());
    }

    @PluginMethod
    @Override
    public void requestPermissions(PluginCall call) {
        List<String> missing = new ArrayList<>();
        if (!LiveLocationService.hasLocationPermission(getContext())) missing.add("location");
        if (!notificationsGranted()) missing.add("notifications");
        if (missing.isEmpty()) {
            call.resolve(permissionResult());
        } else {
            requestPermissionForAliases(missing.toArray(new String[0]), call, "checkPermissions");
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        String apiUrl = call.getString("apiUrl");
        JSArray list = call.getArray("shares");
        if (apiUrl == null || !(apiUrl.startsWith("https://") || apiUrl.startsWith("http://")) || list == null) {
            call.reject("apiUrl and shares are required");
            return;
        }
        List<LiveShares.Share> shares = new ArrayList<>();
        try {
            for (int i = 0; i < list.length(); i++) {
                JSONObject s = list.getJSONObject(i);
                shares.add(new LiveShares.Share(s.getString("id"), s.getString("key"), Instant.parse(s.getString("expiresAt")).toEpochMilli()));
            }
        } catch (JSONException | RuntimeException e) {
            call.reject("Each share needs id, key and an ISO expiresAt");
            return;
        }
        Context context = getContext();
        // Shares the user ended with the notification's Stop button never post again; tell the server again in case the first /end failed.
        EndedShares ended = EndedShares.get(context);
        List<LiveShares.Share> live = new ArrayList<>();
        List<LiveShares.Share> toEnd = new ArrayList<>();
        ended.split(shares, live, toEnd);
        if (!toEnd.isEmpty()) {
            RETRY_ENDS.execute(() -> {
                for (LiveShares.Share share : toEnd) SharePoster.postEnd(apiUrl, share);
            });
        }
        LiveLocationService.SHARES.replace(live, System.currentTimeMillis());
        if (LiveLocationService.SHARES.active(System.currentTimeMillis()).isEmpty()) {
            context.stopService(new Intent(context, LiveLocationService.class));
            call.resolve();
            return;
        }
        if (!LiveLocationService.hasLocationPermission(context)) {
            LiveLocationService.SHARES.clear();
            call.reject("Location permission is not granted");
            return;
        }
        Intent intent = new Intent(context, LiveLocationService.class)
            .putExtra(LiveLocationService.EXTRA_API_URL, apiUrl)
            .putExtra(LiveLocationService.EXTRA_TITLE, call.getString("notificationTitle"))
            .putExtra(LiveLocationService.EXTRA_TEXT, call.getString("notificationText"));
        try {
            ContextCompat.startForegroundService(context, intent);
        } catch (RuntimeException e) {
            // Android refuses a location foreground service when the app is not visible.
            LiveLocationService.SHARES.clear();
            call.reject("Could not start the location service. Open the app and try again.");
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        String id = call.getString("id");
        if (id == null) LiveLocationService.SHARES.clear();
        else LiveLocationService.SHARES.drop(id);
        // A running service ends itself on its next fix too; stopping it here makes the notification go away at once.
        Context context = getContext();
        if (LiveLocationService.SHARES.active(System.currentTimeMillis()).isEmpty() && LiveLocationService.running) {
            context.stopService(new Intent(context, LiveLocationService.class));
        }
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSArray ids = new JSArray();
        for (LiveShares.Share s : LiveLocationService.SHARES.active(System.currentTimeMillis())) ids.put(s.id);
        JSObject result = new JSObject();
        result.put("shareIds", ids);
        call.resolve(result);
    }

    private JSObject permissionResult() {
        JSObject result = new JSObject();
        result.put("location", LiveLocationService.hasLocationPermission(getContext()) ? "granted" : getPermissionState("location").toString());
        result.put("notifications", notificationsGranted() ? "granted" : getPermissionState("notifications").toString());
        return result;
    }

    /** POST_NOTIFICATIONS is a runtime permission only from Android 13. */
    private boolean notificationsGranted() {
        return Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED;
    }
}
