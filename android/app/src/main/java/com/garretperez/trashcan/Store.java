package com.garretperez.trashcan;

import android.content.Context;
import android.content.SharedPreferences;

/** Tiny wrapper over app-private SharedPreferences. Nothing here ever leaves the phone except the key (sent to the Trash Can server). */
final class Store {
    static final String BASE_URL = "https://www.garretperez.com";
    private final SharedPreferences p;

    Store(Context c) { p = c.getApplicationContext().getSharedPreferences("trash", Context.MODE_PRIVATE); }

    String key() { return p.getString("key", null); }
    void setKey(String k) { p.edit().putString("key", k).apply(); }
    void clearAll() { p.edit().clear().apply(); }

    boolean hasHome() { return p.contains("lat") && p.contains("lng"); }
    double lat() { return Double.longBitsToDouble(p.getLong("lat", 0)); }
    double lng() { return Double.longBitsToDouble(p.getLong("lng", 0)); }
    void setHome(double lat, double lng) {
        p.edit().putLong("lat", Double.doubleToRawLongBits(lat)).putLong("lng", Double.doubleToRawLongBits(lng)).apply();
    }
    void clearHome() { p.edit().remove("lat").remove("lng").apply(); }

    long lastNotify() { return p.getLong("lastNotify", 0); }
    void setLastNotify(long t) { p.edit().putLong("lastNotify", t).apply(); }

    String fenceStatus() { return p.getString("fenceStatus", ""); }
    void setFenceStatus(String v) { p.edit().putString("fenceStatus", v).apply(); }

    String lastLog() { return p.getString("lastLog", ""); }
    void setLastLog(String s) { p.edit().putString("lastLog", s).apply(); }
}
