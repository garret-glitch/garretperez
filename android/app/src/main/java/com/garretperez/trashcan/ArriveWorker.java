package com.garretperez.trashcan;

import android.content.Context;

import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.DateFormat;
import java.util.Date;
import java.util.concurrent.TimeUnit;

/** Asks the Trash Can server "is it trash day, and is the can still not done?" and, if so, reminds the kid. No location is ever sent. */
public class ArriveWorker extends Worker {
    public ArriveWorker(@NonNull Context context, @NonNull WorkerParameters params) { super(context, params); }

    /** Runs the arrival check once a connection is available, retrying if the network is flaky. Used by the geofence and the test button. */
    static void enqueue(Context c) {
        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(ArriveWorker.class)
                .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.LINEAR, 30, TimeUnit.SECONDS)
                .build();
        WorkManager.getInstance(c).enqueueUniqueWork("arrive", ExistingWorkPolicy.REPLACE, req);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context c = getApplicationContext();
        Store store = new Store(c);
        String key = store.key();
        if (key == null) return Result.failure();
        try {
            HttpURLConnection conn = (HttpURLConnection) new URL(Store.BASE_URL + "/api/trash").openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(15000);
            conn.setRequestProperty("Authorization", "Bearer " + key);
            conn.setRequestProperty("Accept", "application/json");
            int code = conn.getResponseCode();
            if (code == 401) { log(store, "link no longer valid — open the app and paste a new link"); return Result.failure(); }
            if (code >= 500 || code == 429) return getRunAttemptCount() < 5 ? Result.retry() : Result.failure();
            if (code != 200) { log(store, "server said " + code); return Result.failure(); }
            StringBuilder sb = new StringBuilder();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"))) {
                String line; while ((line = r.readLine()) != null) sb.append(line);
            }
            JSONObject j = new JSONObject(sb.toString());
            boolean trashDay = j.optBoolean("isTrashDay", false);
            boolean done = j.optBoolean("doneToday", false);
            long now = System.currentTimeMillis();
            if (Decision.shouldNotify(trashDay, done, store.lastNotify(), now)) {
                boolean shown = Notifier.show(c, "🗑️ Trash day!", "Welcome home — put the trash can OUT or AWAY, then tap the button.");
                if (shown) store.setLastNotify(now);
                log(store, shown ? "trash day, not done yet → reminded" : "trash day, but notifications are blocked");
            } else {
                log(store, !trashDay ? "not trash day" : done ? "trash day, already done" : "already reminded recently");
            }
            return Result.success();
        } catch (java.io.IOException e) {
            return getRunAttemptCount() < 5 ? Result.retry() : Result.failure();
        } catch (Exception e) {
            log(store, "error: " + e.getClass().getSimpleName());
            return Result.failure();
        }
    }

    private static void log(Store s, String what) {
        s.setLastLog(DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(new Date()) + " — " + what);
    }
}
