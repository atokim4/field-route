package dev.fieldroute.phonetest;

import android.app.Activity;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import java.io.IOException;
import java.io.OutputStream;

/**
 * Answers "take a picture" at once with a made-up one. Switched off unless a test run asks for it with -e camera own:
 * for emulators without a usable camera. Android 11 and later only let the built-in camera app answer.
 */
public class TestCamera extends Activity {
  @SuppressWarnings("deprecation")
  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    Uri target = getIntent().getParcelableExtra(MediaStore.EXTRA_OUTPUT);
    new Thread(() -> {
      int w = 1000, h = 800;
      int[] noise = new int[w * h]; // does not compress well, so it needs several 256 KB parts
      int x = ((int) System.nanoTime()) | 1;
      for (int i = 0; i < noise.length; i += 1) {
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        noise[i] = x | 0xff000000;
      }
      int result = RESULT_CANCELED;
      if (target != null) {
        try (OutputStream out = getContentResolver().openOutputStream(target)) {
          if (out != null && Bitmap.createBitmap(noise, w, h, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.JPEG, 90, out)) {
            result = RESULT_OK;
          }
        } catch (IOException ignored) {
        }
      }
      int code = result;
      runOnUiThread(() -> {
        setResult(code);
        finish();
      });
    }, "test-camera").start();
  }
}
