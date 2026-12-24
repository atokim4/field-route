package dev.fieldroute.phonetest;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.BySelector;
import androidx.test.uiautomator.StaleObjectException;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.Until;
import dev.fieldroute.standin.Line;
import dev.fieldroute.standin.Office;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Pattern;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TestWatcher;
import org.junit.runner.Description;
import org.junit.runner.RunWith;

/**
 * The installed release app on a real Android, with an office that lives in this test.
 * "No network" here means that the office can't be reached; the phone's own radios stay as they are.
 */
@RunWith(AndroidJUnit4.class)
public class OfflineRouteTest {
  private static final int PART = 256 * 1024;
  private final Phone phone = new Phone();
  private final Office office = new Office();
  private final Line line = new Line(office, 38127);
  private final List<String> disabledCameras = new ArrayList<>();
  private String stop;

  @Rule public final TestWatcher explain = new TestWatcher() {
    @Override protected void failed(Throwable e, Description d) { phone.dump(d.getMethodName() + " failed. Requests: " + line.requests()); }
    // Here and not in @After, which would close the app before failed() can look at it.
    @Override protected void finished(Description d) {
      try {
        line.down();
        phone.shell("am force-stop " + Phone.APP);
        if (!disabledCameras.isEmpty()) {
          Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
          ctx.getPackageManager().setComponentEnabledSetting(
              new ComponentName(ctx, TestCamera.class),
              PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
              PackageManager.DONT_KILL_APP);
          for (String pkg : disabledCameras) phone.shell("pm enable " + pkg);
          disabledCameras.clear();
        }
      } catch (Exception e) { Log.w(Phone.TAG, e); }
    }
  };

  @Before public void signedInWithARoute() throws Exception {
    stop = office.addStop("Example Bakery", "Lock the gate", "Read the meter");
    office.addStop("Example Library", "Close the windows");
    line.up();
    phone.reset();
    phone.open();
    signIn();
    phone.find("stop-2");
  }

  @Test public void finishedOffline_killedWhileSending_everythingArrivesOnce() throws Exception {
    line.down();
    phone.tap("stop-1");
    phone.tap("check-0");
    phone.tap("check-1");
    phone.type("signed-by", "A. Customer");
    phone.sign("signature-pad");
    phone.tap("save-signature");
    phone.type("note", "Key is with the baker");
    phone.tap("save-note");
    phone.savedWith("save-note");
    phone.tapTwice("finish");
    phone.read("closed-where", "Saved on this phone.*");
    phone.kill();

    phone.open();
    phone.read("waiting-text", "5 waiting to be sent");
    assertEquals("nothing can have arrived yet", 0, office.stored().size());

    // The second record is stored, its answer never arrives, and the app dies waiting for it.
    phone.tap("waiting-bar");
    phone.read("waiting-count", "5 saved on this phone, not sent yet");
    Line.Hold second = line.holdAnswer("POST", "actions", 1);
    line.up();
    phone.tap("send-now");
    assertTrue("the app sends when the office is back", second.reached(60));
    phone.kill();
    second.drop();
    assertEquals(2, office.stored().size());

    phone.open();
    phone.read("waiting-text", "Everything is sent");
    assertArrived("check", "check", "signature", "note", "finish");
    assertEquals("done", office.status(stop));
    assertEquals("A. Customer", office.stored().get(2).payload.getString("signedBy"));
    assertTrue("the signature has a line in it", office.stored().get(2).payload.getString("path").contains("L"));
    assertEquals("Key is with the baker", office.stored().get(3).payload.getString("text"));
    assertEquals("the lost answer was asked for again, and only that one", 6, answered("POST actions 200"));
    phone.tap("stop-1");
    phone.read("closed-where", "The office has it\\.");
  }

  @Test public void photo_killedHalfway_goesOnWhereItStopped() throws Exception {
    boolean ownCamera = "own".equals(InstrumentationRegistry.getArguments().getString("camera"));
    if (ownCamera) {
      Context ctx = InstrumentationRegistry.getInstrumentation().getTargetContext();
      PackageManager pm = ctx.getPackageManager();
      for (ResolveInfo info : pm.queryIntentActivities(new Intent(MediaStore.ACTION_IMAGE_CAPTURE), 0)) {
        String pkg = info.activityInfo.packageName;
        if (!pkg.equals(ctx.getPackageName())) {
          disabledCameras.add(pkg);
          phone.shell("pm disable-user " + pkg);
        }
      }
      pm.setComponentEnabledSetting(
          new ComponentName(ctx, TestCamera.class),
          PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
          PackageManager.DONT_KILL_APP);
    }
    line.down();
    phone.tap("stop-1");
    phone.tap("photo");
    assumeTrue("this test does not know this phone's camera app", takePicture(ownCamera));
    waitForSavedPhoto();
    line.up();
    phone.tap("finish");
    phone.read("closed-where", "The office has it\\."); // the record is there; now the picture
    phone.device.pressBack();
    phone.read("waiting-text", "Everything is sent");
    int whole = photoParts();

    // Once more on the second stop, and this time the app dies after the first part.
    line.down();
    phone.tap("stop-2");
    phone.tap("photo");
    assertTrue(takePicture(ownCamera));
    waitForSavedPhoto();
    phone.kill();
    Line.Hold firstPart = line.holdAnswer("PUT", "photos/", 0);
    line.up();
    phone.open();
    assertTrue("the picture is sent after a restart", firstPart.reached(60));
    phone.kill();
    firstPart.drop();
    phone.open();
    phone.read("waiting-text", "Everything is sent");

    List<Office.Entry> all = office.stored();
    assertEquals("photo, finish, photo", Arrays.asList("photo", "finish", "photo"), kinds(all));
    int needed = 0;
    for (Office.Entry e : all) if (e.kind.equals("photo")) {
      Office.Photo photo = office.photo(e.payload.getString("photoId"));
      assertTrue("arrived whole, checked by its hash", photo.complete);
      if (ownCamera) assertTrue("needs multiple parts to prove resuming", photo.size() > PART);
      needed += (photo.size() + PART - 1) / PART;
      Log.i(Phone.TAG, "photo of " + photo.size() + " bytes arrived");
    }
    assertEquals("no part was sent twice", needed, photoParts());
    assertTrue(whole > 0);
  }

  @Test public void signInRunsOut_workGoesOn_everythingGoesOutAfterTheNext() throws Exception {
    office.endSession();
    phone.tap("stop-1");
    phone.tap("check-0");
    phone.type("note", "Signed out in between");
    phone.tap("save-note");
    phone.savedWith("save-note");
    phone.tap("finish");
    phone.read("closed-where", "Saved on this phone.*");
    phone.kill();
    phone.open();
    phone.read("waiting-text", "3 waiting to be sent");
    assertEquals(0, office.stored().size());
    phone.tap("waiting-bar");
    phone.tap("signin-again");
    signIn();
    phone.read("waiting-text", "Everything is sent");
    assertArrived("check", "note", "finish");
  }

  @Test public void checkIn_recordsDistanceAndAccuracy() throws Exception {
    phone.tap("stop-1");
    phone.tap("checkin");
    boolean found = positionFound();
    if (!found) phone.read("problem", ".+"); // a reason on the screen, not a silent button
    assumeTrue("this phone has no position right now", found);
    phone.read("checkin-result", "\\d+ m from the stop, the phone is sure to \\d+ m\\..*");
    phone.device.pressBack();
    phone.read("waiting-text", "Everything is sent");
    assertArrived("checkin");
    assertFalse(office.stored().get(0).payload.isNull("accuracyM"));
  }

  @Test public void locationRefused_thenANewDay_yesterdaysStopCanStillBeFinished() throws Exception {
    phone.kill();
    phone.shell("pm revoke " + Phone.APP + " android.permission.ACCESS_FINE_LOCATION");
    phone.shell("pm revoke " + Phone.APP + " android.permission.ACCESS_COARSE_LOCATION");
    phone.open();
    phone.tap("stop-1");
    phone.tap("checkin");
    Pattern denyId = Pattern.compile(".*:id/permission_deny_button");
    Pattern denyText = Pattern.compile("(?i)(don.t allow|deny)");
    long end = SystemClock.uptimeMillis() + 15_000;
    while (SystemClock.uptimeMillis() < end && !phone.device.hasObject(By.res("problem"))) {
      UiObject2 deny = phone.device.findObject(By.res(denyId));
      if (deny == null) deny = phone.device.findObject(By.text(denyText).clickable(true));
      if (deny != null) {
        try { deny.click(); } catch (RuntimeException ignored) {}
        break;
      }
      SystemClock.sleep(400);
    }
    phone.read("problem", "Allow location in the phone settings.*");
    phone.device.pressBack();

    // The route on this phone becomes yesterday's and a new day's route comes in.
    office.nightPasses("Example Garage", "Check the lamp");
    phone.tap("refresh");
    phone.find("left-over");
    phone.find("stop-3");
    line.down();
    phone.kill();
    phone.open();
    phone.find("left-over");
    phone.tap("stop-1");
    phone.tap("finish");
    phone.read("closed-where", "Saved on this phone.*");
    phone.device.pressBack();
    phone.tap("waiting-bar");
    phone.read("waiting-count", "1 saved on this phone, not sent yet");
    line.up();
    phone.tap("send-now");
    phone.read("waiting-count", "Everything is sent");
    assertEquals("done", office.status(stop));
  }

  /** Google Play services may first ask to turn on its "Location Accuracy", in a window over the app. */
  private boolean positionFound() {
    BySelector turnOn = By.res("android", "button1").pkg("com.google.android.gms");
    long end = SystemClock.uptimeMillis() + 60_000;
    while (SystemClock.uptimeMillis() < end) {
      if (phone.device.hasObject(By.res("checkin-result"))) return true;
      if (phone.device.hasObject(By.res("problem"))) return false;
      UiObject2 yes = phone.device.findObject(turnOn);
      if (yes != null) {
        try { yes.click(); Log.i(Phone.TAG, "said yes to Location Accuracy"); } catch (StaleObjectException gone) { /* closed by itself */ }
      }
      SystemClock.sleep(500);
    }
    return false;
  }

  private void signIn() {
    phone.type("server", "http://127.0.0.1:" + line.port());
    phone.type("code", Office.CODE);
    phone.find("pin").setText(Office.PIN); // shown as dots, so it can't be read back
    phone.tap("signin");
    phone.find("waiting-text");
  }

  /** Exactly these records of the first stop, in this order, each once. */
  private void assertArrived(String... expected) {
    List<Office.Entry> all = office.stored();
    assertEquals(Arrays.asList(expected), kinds(all));
    for (int i = 0; i < all.size(); i += 1) {
      assertEquals(stop, all.get(i).stopId);
      assertEquals(i + 1, all.get(i).seq);
    }
    Log.i(Phone.TAG, "arrived once and in order: " + Arrays.toString(expected));
  }

  private static List<String> kinds(List<Office.Entry> all) {
    List<String> kinds = new ArrayList<>();
    for (Office.Entry e : all) kinds.add(e.kind);
    return kinds;
  }

  private int answered(String request) {
    int n = 0;
    for (String r : line.requests()) if (r.equals(request)) n += 1;
    return n;
  }

  private void waitForSavedPhoto() {
    phone.find("photo");
    assertTrue("the photo is saved", phone.appears(By.text("Take another photo"), Phone.WAIT_MS));
  }

  private int photoParts() {
    int n = 0;
    for (String r : line.requests()) if (r.startsWith("PUT photos/") && r.endsWith(" 200")) n += 1;
    return n;
  }

  /** Camera apps differ. This knows the usual names for the shutter, the "use it" button and first-start questions. */
  private boolean takePicture(boolean ownCamera) {
    if (ownCamera) return true;
    Pattern use = Pattern.compile(".*:id/(done_button|btn_done|done|okay|ok|confirm.*|review_approve|.*use_photo.*)", Pattern.CASE_INSENSITIVE);
    Pattern shutter = Pattern.compile(".*:id/(.*shutter.*|.*capture_button.*)", Pattern.CASE_INSENSITIVE);
    Pattern skip = Pattern.compile("(?i)(while using the app|only this time|allow|next|ok|got it|skip|no thanks|don.t allow)");
    long end = SystemClock.uptimeMillis() + 60_000;
    boolean left = phone.device.wait(Until.gone(By.pkg(Phone.APP)), 15_000);
    if (!left) return phone.device.hasObject(By.text("Take another photo"));
    while (SystemClock.uptimeMillis() < end) {
      if (phone.device.hasObject(By.pkg(Phone.APP))) return true;
      for (UiObject2 it : Arrays.asList(
          phone.device.findObject(By.res(use).enabled(true)), phone.device.findObject(By.text(skip).clickable(true)),
          phone.device.findObject(By.res(shutter).enabled(true)))) {
        if (it == null) continue;
        try { it.click(); } catch (RuntimeException gone) { /* the screen changed, look again */ }
        break;
      }
      SystemClock.sleep(1_500);
    }
    return false;
  }
}
