package com.garretperez.trashcan;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Geofences are wiped on reboot and app updates, so put the fence back. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String a = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) {
            if (new Store(context).hasHome()) Fence.register(context, null);
        }
    }
}
