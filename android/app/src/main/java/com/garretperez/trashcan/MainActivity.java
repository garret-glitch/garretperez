package com.garretperez.trashcan;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import com.google.android.gms.location.CurrentLocationRequest;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;

import java.util.ArrayList;
import java.util.List;

public class MainActivity extends Activity {
    private static final int REQ_FG = 1, REQ_BG = 2;
    private static final int BG = Color.parseColor("#B89658"), CARD = Color.parseColor("#D8BC88");
    private static final int INK = Color.parseColor("#1E0E02"), BROWN = Color.parseColor("#6A3808"), MUTED = Color.parseColor("#5A3818");

    private static final String DISCLOSURE =
            "Trash Can Reminder uses your phone's location — including when the app is closed or not in use — "
          + "to notice when you arrive home, so it can remind you to put the trash can out or away on trash day.\n\n"
          + "Your location stays on this phone. It is never sent to us or to anyone else.";

    private Store store;
    private LinearLayout root;
    private LinearLayout panel;
    private TextView statusView, logView;
    private WebView web;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        store = new Store(this);
        build();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (store.key() != null && store.hasHome() && has(Manifest.permission.ACCESS_FINE_LOCATION) && (Build.VERSION.SDK_INT < 29 || has(Manifest.permission.ACCESS_BACKGROUND_LOCATION))) {
            Fence.register(this, null); // idempotent; heals the fence if Play services dropped it
        }
        refresh();
    }

    // ---------- UI ----------
    private int dp(int v) { return (int) (v * getResources().getDisplayMetrics().density + 0.5f); }

    private void build() {
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BG);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int l, t, r, bt;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                l = i.left; t = i.top; r = i.right; bt = i.bottom;
            } else {
                @SuppressWarnings("deprecation") int a = insets.getSystemWindowInsetLeft();
                @SuppressWarnings("deprecation") int c = insets.getSystemWindowInsetTop();
                @SuppressWarnings("deprecation") int d = insets.getSystemWindowInsetRight();
                @SuppressWarnings("deprecation") int e = insets.getSystemWindowInsetBottom();
                l = a; t = c; r = d; bt = e;
            }
            v.setPadding(l, t, r, bt);
            return insets;
        });
        setContentView(root);
        if (store.key() == null) buildSetup(); else buildMain();
    }

    private TextView text(String s, int sp, boolean bold, int color) {
        TextView t = new TextView(this);
        t.setText(s); t.setTextSize(sp); t.setTextColor(color);
        if (bold) t.setTypeface(t.getTypeface(), android.graphics.Typeface.BOLD);
        return t;
    }

    private Button button(String label, View.OnClickListener l) {
        Button bt = new Button(this);
        bt.setText(label); bt.setAllCaps(false); bt.setTextSize(16); bt.setTextColor(Color.parseColor("#F0D898"));
        bt.setBackgroundColor(BROWN); bt.setOnClickListener(l);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52));
        lp.topMargin = dp(8);
        bt.setLayoutParams(lp);
        return bt;
    }

    private void buildSetup() {
        root.removeAllViews();
        ScrollView sv = new ScrollView(this);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(20), dp(40), dp(20), dp(20));
        TextView emoji = text("🗑️", 56, false, INK); emoji.setGravity(Gravity.CENTER);
        TextView title = text("Trash Can Reminder", 22, true, BROWN); title.setGravity(Gravity.CENTER);
        TextView hint = text("Paste the kid link a parent sent you (it looks like garretperez.com/trash#key=…).", 16, false, INK);
        hint.setPadding(0, dp(16), 0, dp(12));
        EditText input = new EditText(this);
        input.setHint("Paste your link here"); input.setSingleLine(false); input.setMinLines(2);
        input.setTextColor(INK); input.setBackgroundColor(CARD); input.setPadding(dp(12), dp(12), dp(12), dp(12));
        col.addView(emoji); col.addView(title); col.addView(hint); col.addView(input);
        col.addView(button("Paste from clipboard", v -> {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            ClipData d = cm.getPrimaryClip();
            if (d != null && d.getItemCount() > 0 && d.getItemAt(0).getText() != null) input.setText(d.getItemAt(0).getText());
        }));
        col.addView(button("Save and continue", v -> {
            String k = Decision.extractKey(input.getText().toString());
            if (k == null) { Toast.makeText(this, "That doesn't look like a Trash Can link.", Toast.LENGTH_LONG).show(); return; }
            store.setKey(k);
            build();
        }));
        sv.addView(col);
        root.addView(sv, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void buildMain() {
        root.removeAllViews();
        Button toggle = button("📍 Home fence", v -> panel.setVisibility(panel.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE));
        LinearLayout.LayoutParams tlp = (LinearLayout.LayoutParams) toggle.getLayoutParams();
        tlp.setMargins(dp(12), dp(8), dp(12), 0);
        root.addView(toggle);

        panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setBackgroundColor(CARD);
        panel.setPadding(dp(16), dp(12), dp(16), dp(12));
        statusView = text("", 16, true, INK);
        logView = text("", 13, false, MUTED);
        panel.addView(statusView);
        panel.addView(logView);
        panel.addView(button("Set home to where I am now", v -> { proceedSetHome(); }));
        panel.addView(button("Turn fence off", v -> { Fence.remove(this); store.clearHome(); refresh(); Toast.makeText(this, "Fence is off.", Toast.LENGTH_SHORT).show(); }));
        panel.addView(button("Test arrival check (as if I just got home)", v -> {
            ArriveWorker.enqueue(this);
            Toast.makeText(this, "Checking with the server…", Toast.LENGTH_SHORT).show();
            v.postDelayed(this::refresh, 6000);
        }));
        panel.addView(button("Send a test reminder", v -> testReminder()));
        panel.addView(button("Open location settings", v -> startActivity(new Intent(android.provider.Settings.ACTION_LOCATION_SOURCE_SETTINGS))));
        panel.addView(button("Change link", v -> new AlertDialog.Builder(this).setTitle("Change link?")
                .setMessage("This clears the saved link and the home fence on this phone.")
                .setPositiveButton("Change", (d, w) -> { Fence.remove(this); store.clearAll(); build(); })
                .setNegativeButton("Cancel", null).show()));
        LinearLayout.LayoutParams plp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        plp.setMargins(dp(12), dp(8), dp(12), 0);
        ScrollView ps = new ScrollView(this);
        ps.addView(panel);
        panel.setVisibility(store.hasHome() ? View.GONE : View.VISIBLE);
        // the panel itself scrolls if it ever outgrows the screen
        LinearLayout holder = new LinearLayout(this);
        holder.setOrientation(LinearLayout.VERTICAL);
        holder.addView(ps);
        root.addView(holder, plp);

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " TrashCanApp/1.0");
        web.setBackgroundColor(BG);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if ("www.garretperez.com".equals(u.getHost())) return false;
                startActivity(new Intent(Intent.ACTION_VIEW, u)); // anything off-site opens in the real browser
                return true;
            }
        });
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        web.loadUrl(Store.BASE_URL + "/trash#key=" + store.key());
        refresh();
    }

    private void refresh() {
        if (statusView == null) return;
        boolean ok = store.hasHome() && has(Manifest.permission.ACCESS_FINE_LOCATION)
                && (Build.VERSION.SDK_INT < 29 || has(Manifest.permission.ACCESS_BACKGROUND_LOCATION));
        statusView.setText(!store.hasHome() ? "Fence: not set yet — stand at home and tap “Set home”."
                : ok ? "Fence: ON (about " + (int) Fence.RADIUS_M + " m around your saved home)"
                : "Fence: saved, but location is not set to “Allow all the time”.");
        String l = store.lastLog();
        String fs = store.fenceStatus();
        logView.setText((fs.isEmpty() ? "" : fs + "\n") + (l.isEmpty() ? "No arrival checks yet." : "Last arrival check: " + l));
    }

    // ---------- permissions + setting home ----------
    private boolean has(String perm) { return checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED; }

    private void proceedSetHome() {
        if (!has(Manifest.permission.ACCESS_FINE_LOCATION)) {
            new AlertDialog.Builder(this).setTitle("Location for your home fence").setMessage(DISCLOSURE)
                    .setPositiveButton("Continue", (d, w) -> {
                        List<String> p = new ArrayList<>();
                        p.add(Manifest.permission.ACCESS_FINE_LOCATION);
                        p.add(Manifest.permission.ACCESS_COARSE_LOCATION);
                        if (Build.VERSION.SDK_INT >= 33) p.add(Manifest.permission.POST_NOTIFICATIONS);
                        requestPermissions(p.toArray(new String[0]), REQ_FG);
                    })
                    .setNegativeButton("No thanks", null).show();
            return;
        }
        if (Build.VERSION.SDK_INT >= 29 && !has(Manifest.permission.ACCESS_BACKGROUND_LOCATION)) {
            new AlertDialog.Builder(this).setTitle("One more step")
                    .setMessage((Build.VERSION.SDK_INT >= 30
                            ? "On the next screen, choose “Allow all the time” for location. "
                            : "Choose “Allow all the time” on the next prompt. ")
                            + "That lets your phone notice you arriving home even when this app is closed.\n\nYour location is never sent anywhere.")
                    .setPositiveButton("Continue", (d, w) -> requestPermissions(new String[]{Manifest.permission.ACCESS_BACKGROUND_LOCATION}, REQ_BG))
                    .setNegativeButton("Not now", null).show();
            return;
        }
        captureHome();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        super.onRequestPermissionsResult(code, perms, res);
        if (code == REQ_FG) {
            if (has(Manifest.permission.ACCESS_FINE_LOCATION)) proceedSetHome();
            else Toast.makeText(this, "Location is needed to set the home fence.", Toast.LENGTH_LONG).show();
        } else if (code == REQ_BG) {
            if (has(Manifest.permission.ACCESS_BACKGROUND_LOCATION)) proceedSetHome();
            else { Toast.makeText(this, "Choose “Allow all the time” so the fence works when the app is closed.", Toast.LENGTH_LONG).show(); refresh(); }
        }
    }

    private void captureHome() {
        statusView.setText("Finding your location…");
        CurrentLocationRequest r = new CurrentLocationRequest.Builder()
                .setPriority(Priority.PRIORITY_HIGH_ACCURACY).setDurationMillis(20000).build();
        try {
            LocationServices.getFusedLocationProviderClient(this).getCurrentLocation(r, null)
                    .addOnSuccessListener(loc -> {
                        if (loc == null) { Toast.makeText(this, "Couldn't get your location — try near a window.", Toast.LENGTH_LONG).show(); refresh(); return; }
                        store.setHome(loc.getLatitude(), loc.getLongitude());
                        Fence.register(this, (ok, err) -> runOnUiThread(() -> {
                            refresh();
                            Toast.makeText(this, ok ? "Home saved. The fence is ON." : "Couldn't start the fence: " + err, Toast.LENGTH_LONG).show();
                        }));
                    })
                    .addOnFailureListener(e -> { Toast.makeText(this, "Couldn't get your location.", Toast.LENGTH_LONG).show(); refresh(); });
        } catch (SecurityException e) {
            Toast.makeText(this, "Location permission is missing.", Toast.LENGTH_LONG).show();
        }
    }

    private void testReminder() {
        if (Build.VERSION.SDK_INT >= 33 && !has(Manifest.permission.POST_NOTIFICATIONS)) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 99);
            Toast.makeText(this, "Allow notifications, then tap the test button again.", Toast.LENGTH_LONG).show();
            return;
        }
        boolean shown = Notifier.show(this, "🗑️ Trash day!", "This is a test. Real reminders appear when you arrive home on trash day.");
        if (!shown) Toast.makeText(this, "Notifications are blocked for this app in Settings.", Toast.LENGTH_LONG).show();
    }
}
