import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import dev.fieldroute.standin.Line;
import dev.fieldroute.standin.Office;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
import java.util.TreeSet;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The office of phone-test, run on the Mac. On Android it lives inside the test. An iOS test can't install an app
 * or look at its server's memory, so it asks for that here: a simulator reaches the Mac's 127.0.0.1 as its own.
 * usage: Control udid app folder-for-results [forgets]
 */
public final class Control {
  static final String APP = "dev.fieldroute.demo";
  static final int OFFICE_PORT = 3000; // the address the app offers by itself, so nobody has to type it
  static final int CONTROL_PORT = 38128;
  private final String udid, app;
  private final Path results;
  private final boolean forgets;
  private String test;
  private Office office;
  private Line line;
  private Line.Hold hold;

  private Control(String[] args) {
    udid = args[0];
    app = args[1];
    results = Path.of(args[2]);
    forgets = args.length > 3 && args[3].equals("forgets");
  }

  public static void main(String[] args) throws Exception {
    Control control = new Control(args);
    HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), CONTROL_PORT), 0);
    server.setExecutor(Executors.newCachedThreadPool());
    server.createContext("/", control::answer);
    server.start();
    Runtime.getRuntime().addShutdownHook(new Thread(control::saveEvidence));
    System.out.println("control ready" + (control.forgets ? ", with an office that forgets ids" : ""));
  }

  private void answer(HttpExchange x) throws IOException {
    String said;
    int status = 200;
    try {
      said = act(x.getRequestURI().getPath(), query(x.getRequestURI().getRawQuery())).toString();
    } catch (Exception e) {
      e.printStackTrace();
      status = 500;
      said = new JSONObject().put("error", String.valueOf(e)).toString();
    }
    System.out.println(java.time.LocalTime.now() + " " + x.getRequestURI() + " " + status);
    byte[] body = said.getBytes(StandardCharsets.UTF_8);
    x.sendResponseHeaders(status, body.length);
    x.getResponseBody().write(body);
    x.close();
  }

  private JSONObject act(String path, Map<String, String> q) throws Exception {
    JSONObject ok = new JSONObject();
    switch (path) {
      case "/fresh": return fresh(q.get("test"));
      case "/up": line.up(); return ok;
      case "/down": line.down(); return ok;
      case "/end-session": office.endSession(); return ok;
      case "/hold": hold = line.holdAnswer(q.get("method"), q.get("start"), Integer.parseInt(q.get("skip"))); return ok;
      case "/held": return ok.put("reached", hold.reached(60));
      case "/drop": hold.drop(); return ok;
      case "/stored": return stored();
      case "/shot": simctl("io", udid, "screenshot", results.resolve(q.get("name") + ".png").toString()); return ok;
      default: throw new IllegalArgumentException("nothing at " + path);
    }
  }

  /** A new install, a new office with two stops, and the line up. */
  private JSONObject fresh(String name) throws Exception {
    saveEvidence();
    if (line != null) line.down();
    if (hold != null) hold.drop();
    simctl("uninstall", udid, APP);
    simctl("install", udid, app);
    test = name;
    office = new Office();
    office.forgets = forgets;
    String stop = office.addStop("Example Bakery", "Lock the gate", "Read the meter");
    office.addStop("Example Library", "Close the windows");
    line = new Line(office, OFFICE_PORT);
    line.up();
    return new JSONObject().put("stop", stop);
  }

  private JSONObject stored() {
    JSONArray entries = new JSONArray(), photos = new JSONArray();
    JSONObject status = new JSONObject();
    for (Office.Entry e : office.stored()) {
      JSONObject payload = new JSONObject();
      for (String key : new TreeSet<>(e.payload.keySet())) payload.put(key, String.valueOf(e.payload.get(key)));
      entries.put(new JSONObject().put("id", e.id).put("stopId", e.stopId).put("seq", e.seq).put("kind", e.kind).put("payload", payload));
      status.put(e.stopId, office.status(e.stopId));
      if (!e.kind.equals("photo")) continue;
      Office.Photo photo = office.photo(e.payload.getString("photoId"));
      photos.put(new JSONObject().put("size", photo.size()).put("received", photo.received()).put("complete", photo.complete));
    }
    return new JSONObject().put("entries", entries).put("photos", photos).put("status", status).put("requests", new JSONArray(line.requests()));
  }

  /** What this office had stored when the test was over, passed or not. */
  private void saveEvidence() {
    if (test == null) return;
    try {
      Files.writeString(results.resolve("office-" + test + ".json"), stored().toString(2) + "\n");
    } catch (Exception e) {
      e.printStackTrace();
    }
  }

  private static void simctl(String... args) throws Exception {
    String[] all = new String[args.length + 2];
    all[0] = System.getProperty("xcrun", "xcrun");
    all[1] = "simctl";
    System.arraycopy(args, 0, all, 2, args.length);
    Process p = new ProcessBuilder(all).inheritIO().start();
    if (!p.waitFor(120, TimeUnit.SECONDS)) {
      p.destroyForcibly();
      throw new IOException("took too long: " + String.join(" ", all));
    }
    if (p.exitValue() != 0) throw new IOException("ended with " + p.exitValue() + ": " + String.join(" ", all));
  }

  private static Map<String, String> query(String raw) {
    Map<String, String> q = new HashMap<>();
    if (raw != null) for (String pair : raw.split("&")) {
      String[] kv = pair.split("=", 2);
      q.put(kv[0], URLDecoder.decode(kv[1], StandardCharsets.UTF_8));
    }
    return q;
  }
}
