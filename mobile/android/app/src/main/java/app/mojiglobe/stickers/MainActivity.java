package app.mojiglobe.stickers;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;

public class MainActivity extends Activity {
    private final int purple = Color.rgb(86, 54, 174);
    private TextView status;
    private LinearLayout packs;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        ScrollView scroll = new ScrollView(this);
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        int margin = Math.round(24 * getResources().getDisplayMetrics().density);
        panel.setOnApplyWindowInsetsListener((view, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
                view.setPadding(margin, margin + bars.top, margin, margin + bars.bottom);
            } else {
                view.setPadding(margin, margin, margin, margin);
            }
            return insets;
        });
        TextView title = new TextView(this);
        title.setText("MojiGlobe Stickers");
        title.setTextColor(purple);
        title.setTextSize(28);
        panel.addView(title);
        EditText transfer = new EditText(this);
        transfer.setHint("MojiGlobe transfer link");
        transfer.setSingleLine(true);
        transfer.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        panel.addView(transfer);
        Button fetch = new Button(this);
        fetch.setText("Load pack");
        panel.addView(fetch);
        status = new TextView(this);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        panel.addView(status);
        packs = new LinearLayout(this);
        packs.setOrientation(LinearLayout.VERTICAL);
        panel.addView(packs);
        scroll.addView(panel);
        setContentView(scroll);
        fetch.setOnClickListener(view -> {
            String link = transfer.getText().toString().trim();
            fetch.setEnabled(false);
            status.setText("Loading pack…");
            new Thread(() -> {
                try {
                    StickerProvider.store(this, download(link));
                    runOnUiThread(() -> {
                        transfer.setText("");
                        status.setText("");
                        renderPacks();
                    });
                } catch (Exception error) {
                    runOnUiThread(() -> status.setText("Could not load the pack. Check the transfer link and try again."));
                } finally {
                    runOnUiThread(() -> fetch.setEnabled(true));
                }
            }).start();
        });
        renderPacks();
    }

    private JSONObject download(String link) throws Exception {
        URI source = URI.create(link);
        String fragment = source.getRawFragment();
        if (!"https".equals(source.getScheme()) || source.getHost() == null || source.getRawUserInfo() != null
                || fragment == null || !fragment.matches("whatsapp=[A-Za-z0-9_-]{32}")) {
            throw new IOException("Invalid transfer link");
        }
        URI endpoint = new URI("https", null, source.getHost(), source.getPort(), "/api/whatsapp/redeem", null, null);
        HttpURLConnection connection = (HttpURLConnection) endpoint.toURL().openConnection();
        connection.setRequestMethod("POST");
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(45000);
        connection.setRequestProperty("Content-Type", "application/json");
        connection.setDoOutput(true);
        try {
            byte[] request = new JSONObject().put("token", fragment.substring(9)).toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream output = connection.getOutputStream()) { output.write(request); }
            if (connection.getResponseCode() != 200) throw new IOException("Pack unavailable");
            try (InputStream input = connection.getInputStream(); ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                for (int count; (count = input.read(buffer)) != -1; ) {
                    if (bytes.size() + count > 4_300_000) throw new IOException("Pack too large");
                    bytes.write(buffer, 0, count);
                }
                return new JSONObject(bytes.toString("UTF-8"));
            }
        } finally { connection.disconnect(); }
    }

    private void renderPacks() {
        packs.removeAllViews();
        for (JSONObject pack : StickerProvider.list(this)) {
            Button add = new Button(this);
            JSONArray stickers = pack.optJSONArray("stickers");
            add.setText(pack.optString("name") + " · " + (stickers == null ? 0 : stickers.length()) + "\nAdd to WhatsApp");
            add.setTextColor(purple);
            add.setOnClickListener(view -> install(pack));
            packs.addView(add);
        }
    }

    private void install(JSONObject pack) {
        Intent enable = new Intent("com.whatsapp.intent.action.ENABLE_STICKER_PACK");
        enable.putExtra("sticker_pack_id", pack.optString("identifier"));
        enable.putExtra("sticker_pack_name", pack.optString("name"));
        enable.putExtra("sticker_pack_authority", getPackageName() + ".packs");
        try { startActivityForResult(enable,1); }
        catch (ActivityNotFoundException error) { status.setText("Install WhatsApp to add this pack."); }
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode,resultCode,data);
        if (requestCode == 1 && resultCode == RESULT_OK) status.setText("Pack added to WhatsApp.");
        else if (requestCode == 1 && data != null && data.hasExtra("validation_error")) {
            status.setText("WhatsApp could not add this pack.");
        }
    }
}
