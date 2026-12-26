package dev.fieldroute.standin;

import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What the real server does for one worker and one day, kept in memory.
 * Not here: Postgres, other workers, and the office changing its mind. Those are tested against the real server.
 */
public final class Office {
  public static final String WORKER = "00000000-0000-4000-8000-0000000000aa";
  public static final String CODE = "TEST-1";
  public static final String PIN = "4711";

  /** One stored record, in the order of arrival. */
  public static final class Entry {
    public final String id, stopId, kind;
    public final int seq;
    public final JSONObject payload;
    final String print;
    final JSONObject receipt;

    Entry(JSONObject a, String print, JSONObject receipt) throws JSONException {
      id = a.getString("id"); stopId = a.getString("stopId"); kind = a.getString("kind"); seq = a.getInt("seq");
      payload = a.getJSONObject("payload"); this.print = print; this.receipt = receipt;
    }
  }

  public static final class Photo {
    final int size;
    final String sha256;
    byte[] bytes = new byte[0];
    public boolean complete;
    Photo(int size, String sha256) { this.size = size; this.sha256 = sha256; }
    public int received() { return bytes.length; }
    public int size() { return size; }
  }

  public static final class Reply {
    public final int status;
    public final JSONObject body;
    Reply(int status, JSONObject body) { this.status = status; this.body = body; }
  }

  private final Map<String, JSONObject> stops = new LinkedHashMap<>();
  private final Map<String, Entry> entries = new LinkedHashMap<>();
  private final Map<String, Photo> photos = new LinkedHashMap<>();
  private String token;
  private final Set<String> yesterdays = new HashSet<>();
  private String today; // known once a night has passed
  private boolean nightPassed;
  /** Worse than the real server on purpose: a repeated record counts as a new one. A test that still passes then proves nothing. */
  public boolean forgets;

  /** The phone asks by its own date, so a stop is on the route of whichever day is asked for. */
  public synchronized String addStop(String customer, String... checklist) throws JSONException {
    String id = UUID.randomUUID().toString();
    stops.put(id, new JSONObject().put("id", id).put("position", stops.size() + 1).put("customer", customer)
        .put("address", (stops.size() + 1) + " Example Street").put("lat", 41.31).put("lng", 69.28).put("fenceM", 120)
        .put("window", "9:00 to 11:00").put("instructions", "").put("checklist", new JSONArray(Arrays.asList(checklist)))
        .put("status", "planned").put("version", 1).put("accepted", new JSONArray()));
    return id;
  }

  public synchronized List<Entry> stored() { return new ArrayList<>(entries.values()); }
  public synchronized Photo photo(String id) { return photos.get(id); }
  public synchronized String status(String stopId) { return stops.get(stopId).optString("status"); }
  /** As if the session had run out. */
  public synchronized void endSession() { token = null; }
  /** The stops so far were yesterday's, and there is a new one for today. The next answer moves them, as the phone can't be waited for until midnight. */
  public synchronized void nightPasses(String customer, String... checklist) throws JSONException {
    yesterdays.addAll(stops.keySet());
    addStop(customer, checklist);
    nightPassed = true;
  }

  private static String dayBefore(String ymd) throws Exception {
    java.text.SimpleDateFormat fmt = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US);
    java.util.Calendar cal = java.util.Calendar.getInstance();
    cal.setTime(fmt.parse(ymd));
    cal.add(java.util.Calendar.DAY_OF_MONTH, -1);
    return fmt.format(cal.getTime());
  }

  public synchronized Reply answer(String method, String path, Map<String, String> query, String bearer, byte[] body) throws Exception {
    if (method.equals("POST") && path.equals("login")) {
      JSONObject in = new JSONObject(new String(body, "UTF-8"));
      if (!CODE.equals(in.optString("code")) || !PIN.equals(in.optString("pin"))) return refuse(401, "signin_required", "Wrong code or PIN");
      token = UUID.randomUUID().toString();
      return ok(new JSONObject().put("token", token).put("role", "worker")
          .put("worker", new JSONObject().put("id", WORKER).put("name", "Test Worker")));
    }
    if (token == null || !token.equals(bearer)) return refuse(401, "signin_required", "Sign in again");
    if (method.equals("GET") && path.equals("route")) {
      JSONArray list = new JSONArray();
      String asked = query.get("date");
      for (Map.Entry<String, JSONObject> stop : stops.entrySet()) {
        if (nightPassed) today = asked;
        String day = today == null ? asked : yesterdays.contains(stop.getKey()) ? dayBefore(today) : today;
        if (nightPassed || day.equals(asked)) list.put(new JSONObject(stop.getValue().toString()).put("routeDate", day));
      }
      nightPassed = false;
      return ok(new JSONObject().put("stops", list));
    }
    if (method.equals("POST") && path.equals("actions")) return take(new JSONObject(new String(body, "UTF-8")));
    if (path.startsWith("photos/")) {
      String id = path.substring("photos/".length());
      Photo photo = photos.get(id);
      if (photo == null) return refuse(403, "not_your_stop", "No record of yours names this photo");
      if (method.equals("GET")) return progress(id, photo);
      if (method.equals("PUT")) return part(id, photo, Integer.parseInt(query.get("offset")), body);
    }
    return refuse(404, "bad_request", "There is nothing at this address");
  }

  private Reply take(JSONObject a) throws JSONException {
    String id = a.getString("id"), stopId = a.getString("stopId"), kind = a.getString("kind");
    JSONObject stop = stops.get(stopId);
    if (stop == null) return refuse(403, "not_your_stop", "This stop was never on your route");
    String print = print(a);
    Entry earlier = entries.get(id);
    if (earlier != null && !forgets) {
      if (!earlier.print.equals(print)) return refuse(422, "key_reused", "This id was already used for a different record");
      return ok(earlier.receipt);
    }
    int expected = 1;
    boolean closed = !stop.getString("status").equals("planned") && !stop.getString("status").equals("in_progress");
    for (Entry e : entries.values()) if (e.stopId.equals(stopId)) expected += 1;
    if (a.getInt("seq") != expected && !forgets) {
      Reply no = refuse(409, "out_of_order", "Record " + expected + " of this stop has to come first");
      no.body.put("expectedSeq", expected);
      return no;
    }
    if (kind.equals("photo") && photos.containsKey(a.getJSONObject("payload").getString("photoId"))) {
      return refuse(422, "key_reused", "This photo id was already used");
    }
    boolean closing = kind.equals("finish") || kind.equals("could_not");
    boolean held = closed && closing;
    if (!closed) stop.put("status", kind.equals("finish") ? "done" : kind.equals("could_not") ? "could_not" : "in_progress");
    JSONObject receipt = new JSONObject().put("actionId", id).put("outcome", held ? "held" : "applied")
        .put("conflict", held ? "finished_twice" : JSONObject.NULL).put("stopStatus", stop.getString("status")).put("serverTime", System.currentTimeMillis());
    if (kind.equals("photo")) {
      JSONObject p = a.getJSONObject("payload");
      photos.put(p.getString("photoId"), new Photo(p.getInt("size"), p.getString("sha256")));
    }
    entries.put(earlier == null ? id : UUID.randomUUID().toString(), new Entry(a, print, receipt));
    return ok(receipt);
  }

  private Reply part(String id, Photo photo, int offset, byte[] bytes) throws Exception {
    if (photo.complete) return progress(id, photo);
    if (offset != photo.bytes.length) {
      Reply no = refuse(409, "wrong_offset", "Go on from byte " + photo.bytes.length);
      no.body.put("received", photo.bytes.length);
      return no;
    }
    if (bytes.length == 0 || offset + bytes.length > photo.size) return refuse(400, "bad_request", "The part does not fit the photo");
    byte[] all = Arrays.copyOf(photo.bytes, offset + bytes.length);
    System.arraycopy(bytes, 0, all, offset, bytes.length);
    photo.bytes = all;
    if (all.length < photo.size) return progress(id, photo);
    StringBuilder hex = new StringBuilder();
    for (byte b : MessageDigest.getInstance("SHA-256").digest(all)) hex.append(String.format("%02x", b));
    if (!hex.toString().equals(photo.sha256)) {
      photo.bytes = new byte[0];
      Reply no = refuse(422, "hash_mismatch", "The photo arrived damaged, send it again");
      no.body.put("received", 0);
      return no;
    }
    photo.complete = true;
    return progress(id, photo);
  }

  private static Reply progress(String id, Photo photo) throws JSONException {
    return ok(new JSONObject().put("photoId", id).put("received", photo.bytes.length).put("complete", photo.complete));
  }

  /** Everything that must be the same when an id is repeated. `phoneSentAt` changes with every try. */
  private static String print(JSONObject a) throws JSONException {
    StringBuilder all = new StringBuilder();
    for (String key : new String[] {"deviceId", "stopId", "seq", "kind", "baseVersion", "phoneTime"}) all.append(a.get(key)).append('\n');
    JSONObject payload = a.getJSONObject("payload");
    TreeSet<String> keys = new TreeSet<>();
    for (java.util.Iterator<String> i = payload.keys(); i.hasNext(); ) keys.add(i.next());
    for (String key : keys) all.append(key).append('=').append(payload.get(key)).append('\n');
    return all.toString();
  }

  private static Reply ok(JSONObject body) { return new Reply(200, body); }
  private static Reply refuse(int status, String error, String message) throws JSONException {
    return new Reply(status, new JSONObject().put("error", error).put("message", message));
  }
}
