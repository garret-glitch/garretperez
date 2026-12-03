package com.garretperez.trashcan;

/** Pure logic (no Android classes) so it can be unit-tested on a normal JVM. */
final class Decision {
    /** Don't nag again within this long of the last reminder. */
    static final long COOLDOWN_MS = 3L * 60 * 60 * 1000;

    private Decision() {}

    /** Remind only on trash day, only if nobody has tapped yet today, and not more than once per cooldown. */
    static boolean shouldNotify(boolean isTrashDay, boolean doneToday, long lastNotifyMs, long nowMs) {
        if (!isTrashDay) return false;
        if (doneToday) return false;
        return lastNotifyMs <= 0 || nowMs - lastNotifyMs >= COOLDOWN_MS;
    }

    /** Pulls the secret key out of whatever the user pasted (a full kid link, or just the key). */
    static String extractKey(String pasted) {
        if (pasted == null) return null;
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("[kp]_[A-Za-z0-9_-]{22}").matcher(pasted);
        return m.find() ? m.group() : null;
    }
}
