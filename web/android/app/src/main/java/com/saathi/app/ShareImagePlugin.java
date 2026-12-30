package com.saathi.app;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * Contract: web/src/native/shareImage.ts. The WebView has no Web Share with files and cannot download blob links, so the
 * web page sends the JPEG here as base64. It is written to the cache folder (covered by cache-path in file_paths.xml)
 * and opened in the Android share sheet through the FileProvider declared in AndroidManifest.xml.
 */
@CapacitorPlugin(name = "ShareImage")
public class ShareImagePlugin extends Plugin {

    private static final String FOLDER = "shared-images";
    private static final int MAX_BYTES = 10 * 1024 * 1024; // the web collage is about 1 MB

    @PluginMethod
    public void share(PluginCall call) {
        String data = call.getString("data");
        if (data == null || data.isEmpty()) {
            call.reject("data is required");
            return;
        }
        byte[] bytes;
        try {
            bytes = Base64.decode(data, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            call.reject("data is not base64");
            return;
        }
        if (bytes.length == 0 || bytes.length > MAX_BYTES) {
            call.reject("The picture is empty or too large");
            return;
        }
        Context context = getContext();
        try {
            File folder = new File(context.getCacheDir(), FOLDER);
            if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("Cannot create " + folder);
            File[] old = folder.listFiles();
            if (old != null) for (File file : old) file.delete(); // the previous collage; the name below is fixed by us, never by the page
            File file = new File(folder, "saathi-trip-collage-" + System.currentTimeMillis() + ".jpg");
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(bytes);
            }
            Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("image/jpeg");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, call.getString("title", "Share collage"));
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(chooser);
            call.resolve();
        } catch (IOException | RuntimeException e) {
            call.reject("Could not open the share sheet", e);
        }
    }
}
