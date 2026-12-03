package com.garretperez.trashcan;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;

import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingClient;
import com.google.android.gms.location.GeofencingRequest;
import com.google.android.gms.location.LocationServices;

/** The geofence: a circle around the saved home spot. Google's Play services watches it and wakes us on ENTER. */
final class Fence {
    static final float RADIUS_M = 250f;

    private Fence() {}

    interface Result { void done(boolean ok, String error); }

    private static PendingIntent pending(Context c) {
        // Geofencing requires a MUTABLE pending intent (Play services adds the event to it).
        return PendingIntent.getBroadcast(c, 0, new Intent(c, GeofenceReceiver.class),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
    }

    @SuppressLint("MissingPermission") // callers check permissions first
    static void register(Context c, Result cb) {
        Store s = new Store(c);
        if (!s.hasHome()) { if (cb != null) cb.done(false, "No home saved"); return; }
        try {
            Geofence g = new Geofence.Builder()
                    .setRequestId("home")
                    .setCircularRegion(s.lat(), s.lng(), RADIUS_M)
                    .setExpirationDuration(Geofence.NEVER_EXPIRE)
                    .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_ENTER)
                    .build();
            GeofencingRequest req = new GeofencingRequest.Builder()
                    .setInitialTrigger(0) // don't fire just because we're already inside when it's set
                    .addGeofence(g)
                    .build();
            GeofencingClient client = LocationServices.getGeofencingClient(c);
            client.addGeofences(req, pending(c))
                    .addOnSuccessListener(v -> { s.setFenceStatus("Google accepted the fence at " + now()); if (cb != null) cb.done(true, null); })
                    .addOnFailureListener(e -> { String why = friendly(e); s.setFenceStatus("The fence is NOT working: " + why); if (cb != null) cb.done(false, why); });
        } catch (SecurityException e) {
            s.setFenceStatus("Location permission missing");
            if (cb != null) cb.done(false, "Location permission missing");
        }
    }

    /** Turns Google's numeric geofence errors into something a parent can act on. */
    static String friendly(Exception e) {
        if (e instanceof ApiException) {
            switch (((ApiException) e).getStatusCode()) {
                case 1000: return "Google can't watch the fence yet. Turn on “Location Accuracy” (Settings → Location → Location services), then tap “Set home” again.";
                case 1004: return "Location must be set to “Allow all the time” for this app (Settings → Apps → Trash Can Reminder → Permissions → Location).";
                case 1001: return "Too many geofences are already registered on this phone.";
                default: return "Google error " + ((ApiException) e).getStatusCode();
            }
        }
        return String.valueOf(e.getMessage());
    }

    private static String now() { return java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(new java.util.Date()); }

    static void remove(Context c) {
        LocationServices.getGeofencingClient(c).removeGeofences(pending(c));
    }
}
