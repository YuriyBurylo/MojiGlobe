package app.mojiglobe.stickers;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.text.TextUtils;
import android.util.AtomicFile;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

public class StickerProvider extends ContentProvider {
    private static final String[] METADATA = {
        "sticker_pack_identifier", "sticker_pack_name", "sticker_pack_publisher", "sticker_pack_icon",
        "android_play_store_link", "ios_app_download_link", "sticker_pack_publisher_email",
        "sticker_pack_publisher_website", "sticker_pack_privacy_policy_website",
        "sticker_pack_license_agreement_website", "image_data_version", "whatsapp_will_not_cache_stickers",
        "animated_sticker_pack"
    };

    private static File directory(Context context) { return new File(context.getFilesDir(),"packs"); }
    private static boolean validId(String id) { return id != null && id.matches("[a-f0-9]{24}"); }

    private static byte[] artwork(String base64, int length, int edge, String mime) throws IOException {
        byte[] data = Base64.decode(base64, Base64.DEFAULT);
        BitmapFactory.Options dimensions = new BitmapFactory.Options();
        dimensions.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(data,0,data.length,dimensions);
        if (data.length > length || dimensions.outWidth != edge || dimensions.outHeight != edge || !mime.equals(dimensions.outMimeType)) {
            throw new IOException("Invalid sticker artwork");
        }
        return data;
    }

    static void store(Context context, JSONObject pack) throws Exception {
        String id = pack.getString("identifier");
        JSONArray stickers = pack.getJSONArray("stickers");
        if (!validId(id) || pack.getString("name").isEmpty() || stickers.length() < 3 || stickers.length() > 30) {
            throw new IOException("Invalid pack");
        }
        byte[] tray = artwork(pack.getString("tray"),50000,96,"image/png");
        List<byte[]> images = new ArrayList<>();
        for (int i = 0; i < stickers.length(); i++) {
            JSONObject sticker = stickers.getJSONObject(i);
            if (!("sticker-"+(i+1)+".webp").equals(sticker.getString("file"))) throw new IOException("Invalid sticker name");
            images.add(artwork(sticker.getString("webp"),100000,512,"image/webp"));
        }
        File dir = directory(context);
        File files = new File(dir,id);
        if (!files.isDirectory() && !files.mkdirs() && !files.isDirectory()) throw new IOException("Sticker storage unavailable");
        write(new File(files,"tray.png"),tray);
        for (int i=0; i<images.size(); i++) write(new File(files,"sticker-"+(i+1)+".webp"),images.get(i));
        for (int i=0; i<stickers.length(); i++) stickers.getJSONObject(i).remove("webp");
        pack.remove("tray");
        write(new File(dir,id+".json"),pack.toString().getBytes(StandardCharsets.UTF_8));
    }

    private static void write(File target, byte[] bytes) throws IOException {
        AtomicFile file = new AtomicFile(target);
        FileOutputStream stream = file.startWrite();
        try {
            stream.write(bytes);
            file.finishWrite(stream);
        } catch (IOException error) { file.failWrite(stream); throw error; }
    }

    private static JSONObject read(Context context, String id) {
        if (!validId(id)) return null;
        try {
            byte[] data = new AtomicFile(new File(directory(context),id+".json")).readFully();
            return new JSONObject(new String(data,StandardCharsets.UTF_8));
        } catch (Exception error) { return null; }
    }

    static List<JSONObject> list(Context context) {
        List<JSONObject> results = new ArrayList<>();
        String[] files = directory(context).list((dir,name)->name.matches("[a-f0-9]{24}\\.json"));
        if (files != null) for (String file : files) {
            JSONObject pack = read(context,file.substring(0,24));
            if (pack != null) results.add(pack);
        }
        return results;
    }

    @Override public boolean onCreate() { return true; }

    @Override public Cursor query(Uri uri,String[] fields,String filter,String[] arguments,String order) {
        List<String> path = uri.getPathSegments();
        if (path.size()==1 && path.get(0).equals("metadata")) {
            MatrixCursor cursor = new MatrixCursor(METADATA);
            for (JSONObject pack : list(getContext())) addMetadata(cursor,pack);
            return cursor;
        }
        if (path.size()!=2) return null;
        JSONObject pack = read(getContext(),path.get(1));
        if (path.get(0).equals("metadata")) {
            MatrixCursor cursor = new MatrixCursor(METADATA);
            if (pack != null) addMetadata(cursor,pack);
            return cursor;
        }
        if (!path.get(0).equals("stickers")) return null;
        MatrixCursor cursor = new MatrixCursor(new String[]{"sticker_file_name","sticker_emoji","sticker_accessibility_text"});
        JSONArray stickers = pack == null ? null : pack.optJSONArray("stickers");
        if (stickers != null) for (int i=0; i<stickers.length(); i++) {
            JSONObject sticker = stickers.optJSONObject(i);
            JSONArray emojis = sticker.optJSONArray("emojis");
            List<String> tags = new ArrayList<>();
            for (int n=0; emojis!=null && n<Math.min(emojis.length(),3); n++) tags.add(emojis.optString(n));
            cursor.addRow(new Object[]{sticker.optString("file"),TextUtils.join(",",tags),""});
        }
        return cursor;
    }

    private void addMetadata(MatrixCursor cursor,JSONObject pack) {
        cursor.addRow(new Object[]{pack.optString("identifier"),pack.optString("name"),pack.optString("publisher"),
            "tray.png","","","","","","","1",0,0});
    }

    @Override public AssetFileDescriptor openAssetFile(Uri uri,String mode) throws FileNotFoundException {
        List<String> path = uri.getPathSegments();
        if (!"r".equals(mode)||path.size()!=3||!path.get(0).equals("stickers_asset")) throw new FileNotFoundException();
        JSONObject pack = read(getContext(),path.get(1));
        if (pack==null) throw new FileNotFoundException();
        String name = path.get(2);
        boolean found = "tray.png".equals(name);
        JSONArray stickers = pack.optJSONArray("stickers");
        for (int i=0;!found && stickers!=null && i<stickers.length();i++) {
            JSONObject sticker = stickers.optJSONObject(i);
            found = name.equals(sticker.optString("file"));
        }
        if (!found) throw new FileNotFoundException();
        File file = new File(new File(directory(getContext()),path.get(1)),name);
        ParcelFileDescriptor descriptor = ParcelFileDescriptor.open(file,ParcelFileDescriptor.MODE_READ_ONLY);
        return new AssetFileDescriptor(descriptor,0,descriptor.getStatSize());
    }

    @Override public String getType(Uri uri) {
        List<String> path=uri.getPathSegments();
        if (path.size()==3 && path.get(0).equals("stickers_asset")) return path.get(2).equals("tray.png")?"image/png":"image/webp";
        if (path.isEmpty()) return null;
        String kind=path.size()==2&&path.get(0).equals("metadata")?"item":"dir";
        return "vnd.android.cursor."+kind+"/vnd."+uri.getAuthority()+"."+path.get(0);
    }
    @Override public Uri insert(Uri uri,ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri,String filter,String[] args) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri,ContentValues values,String filter,String[] args) { throw new UnsupportedOperationException(); }
}
