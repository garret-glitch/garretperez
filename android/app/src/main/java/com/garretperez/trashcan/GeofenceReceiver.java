package com.garretperez.trashcan;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingEvent;

import java.text.DateFormat;
import java.util.Date;

/** Woken by Google Play services when the phone enters the home fence. */
public class GeofenceReceiver extends BroadcastReceiver {
    private static final String TAG = "TrashFence";

    @Override
    public void onReceive(Context context, Intent intent) {
        GeofencingEvent ev = GeofencingEvent.fromIntent(intent);
        if (ev == null) { Log.w(TAG, "onReceive: no geofencing event in intent"); return; }
        if (ev.hasError()) { Log.w(TAG, "onReceive: geofencing error " + ev.getErrorCode()); return; }
        int t = ev.getGeofenceTransition();
        Log.i(TAG, "onReceive: transition=" + t);
        if (t != Geofence.GEOFENCE_TRANSITION_ENTER) return;
        // Breadcrumb so the panel shows the fence really fired, even if the server check is delayed or fails.
        new Store(context).setLastLog(DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(new Date()) + " — fence entered, checking…");
        ArriveWorker.enqueue(context); // the network check runs in WorkManager: it waits for a connection and retries
    }
}
