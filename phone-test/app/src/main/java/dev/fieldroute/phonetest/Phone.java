package dev.fieldroute.phonetest;

import android.graphics.Point;
import android.graphics.Rect;
import android.os.SystemClock;
import android.util.Log;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.BySelector;
import androidx.test.uiautomator.StaleObjectException;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.Until;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** The worker's hands. React Native shows a testID as the resource id, without a package in front. */
final class Phone {
  static final String APP = "dev.fieldroute.demo";
  static final String TAG = "FieldRouteTest";
  static final long WAIT_MS = 60_000;
  final UiDevice device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());

  String shell(String command) throws IOException { return device.executeShellCommand(command).trim(); }

  /** As after a fresh install, with the permissions already given. */
  void reset() throws IOException {
    shell("input keyevent KEYCODE_WAKEUP");
    shell("wm dismiss-keyguard");
    if (!shell("pm path " + APP).startsWith("package:")) throw new AssertionError("Install the app APK first: " + APP);
    shell("pm clear " + APP);
    for (String p : new String[] {"ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "CAMERA"}) shell("pm grant " + APP + " android.permission." + p);
    if (android.os.Build.VERSION.SDK_INT <= 28) {
      shell("pm grant " + APP + " android.permission.WRITE_EXTERNAL_STORAGE");
      shell("pm grant " + APP + " android.permission.READ_EXTERNAL_STORAGE");
    }
  }

  void open() throws IOException {
    shell("am start -W -n " + APP + "/.MainActivity");
    if (!device.wait(Until.hasObject(By.pkg(APP)), WAIT_MS)) throw new AssertionError("The app did not open");
  }

  /** What Android does when the user stops an app in the settings: no warning, no last words. */
  void kill() throws IOException {
    if (shell("pidof " + APP).isEmpty()) throw new AssertionError("The app was not running, so this kill proves nothing");
    shell("am force-stop " + APP);
    long end = SystemClock.uptimeMillis() + 10_000;
    while (!shell("pidof " + APP).isEmpty()) {
      if (SystemClock.uptimeMillis() > end) throw new AssertionError("The app is still running after force-stop");
      SystemClock.sleep(100);
    }
    Log.i(TAG, "app killed");
  }

  /** Scrolls until it is on the screen and clear of the navigation bar, or can't go any higher. */
  UiObject2 find(String id) {
    BySelector which = By.res(id);
    device.wait(Until.hasObject(which), 5_000);
    int h = device.getDisplayHeight();
    Rect before = null;
    for (int i = 0; i < 24; i += 1) {
      try {
        UiObject2 it = device.findObject(which);
        if (it != null) {
          Rect at = it.getVisibleBounds();
          if (at.bottom < h * 0.88 || at.equals(before)) return it;
          before = at;
        }
      } catch (StaleObjectException redrawn) { continue; }
      scroll(i < 12 ? 0.3 : -0.3);
    }
    throw new AssertionError("Not on the screen: " + id);
  }

  /** At the very edge, where there is no button and no signature field to touch. */
  private void scroll(double part) {
    int h = device.getDisplayHeight(), x = device.getDisplayWidth() / 80, from = (int) (h * (0.55 + part / 2));
    device.swipe(x, from, x, (int) (from - h * part), 25);
    SystemClock.sleep(400);
  }

  void tap(String id) {
    find(id);
    device.wait(Until.hasObject(By.res(id).enabled(true)), 15_000);
    try { find(id).click(); } catch (StaleObjectException redrawn) { find(id).click(); }
  }

  /**
   * Two real touches, about as fast as a finger can. They go to a place on the screen, so the button has to
   * stand still first: on a Pixel 8 Pro both once landed where it had been before the screen above it grew.
   */
  void tapTwice(String id) {
    Rect before = null;
    long end = SystemClock.uptimeMillis() + 15_000;
    while (true) {
      Rect now = null;
      try {
        UiObject2 it = find(id);
        if (it.isEnabled()) now = it.getVisibleBounds();
      } catch (StaleObjectException redrawn) { /* look again */ }
      if (now != null && now.equals(before)) break;
      if (SystemClock.uptimeMillis() > end) throw new AssertionError(id + " never stood still and enabled, last seen at " + now);
      before = now;
      SystemClock.sleep(250);
    }
    Log.i(TAG, "tapping twice: " + id + " at " + before);
    device.click(before.centerX(), before.centerY());
    device.click(before.centerX(), before.centerY());
  }

  /** A saved form empties itself, and its button goes grey in the same step in which the record appears above it. */
  void savedWith(String id) {
    if (!device.wait(Until.hasObject(By.res(id).enabled(false)), 15_000)) throw new AssertionError(id + " was tapped, but nothing was saved");
  }

  void type(String id, String text) {
    find(id).setText(text);
    if (!device.wait(Until.hasObject(By.res(id).text(text)), 10_000)) throw new AssertionError("Could not type into " + id);
  }

  void sign(String id) {
    Rect r = find(id).getVisibleBounds();
    Point[] stroke = new Point[9];
    for (int i = 0; i < stroke.length; i += 1) stroke[i] = new Point(r.left + r.width() * (i + 1) / 10, r.centerY() + (i % 2 == 0 ? -1 : 1) * r.height() / 6);
    device.swipe(stroke, 12);
  }

  /** Waits for a text like this in the element with this id. */
  String read(String id, String pattern) {
    find(id);
    UiObject2 it = device.wait(Until.findObject(By.res(id).text(Pattern.compile(pattern, Pattern.DOTALL))), WAIT_MS);
    if (it == null) {
      UiObject2 now = device.findObject(By.res(id));
      throw new AssertionError(id + " should say /" + pattern + "/ but says: " + (now == null ? "nothing" : now.getText()));
    }
    return it.getText();
  }

  boolean appears(BySelector which, long ms) { return device.wait(Until.hasObject(which), ms); }

  /** What was on the screen, for the log of a phone nobody can look at. */
  void dump(String why) {
    Log.e(TAG, why);
    try {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      device.dumpWindowHierarchy(out);
      Matcher node = Pattern.compile("text=\"([^\"]*)\" resource-id=\"([^\"]*)\"").matcher(out.toString("UTF-8"));
      while (node.find()) if (!node.group(1).isEmpty() || !node.group(2).isEmpty()) Log.e(TAG, "on the screen: " + node.group(2) + " \"" + node.group(1) + "\"");
    } catch (IOException e) { Log.e(TAG, "no dump", e); }
  }
}
