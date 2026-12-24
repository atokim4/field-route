package dev.fieldroute.standin;

import java.io.BufferedInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** The connection to the office: HTTP on 127.0.0.1 that can be gone, or stop at an exact moment. */
public final class Line {
  /** Stops one request after the office has stored it and before the phone gets the answer. */
  public static final class Hold {
    private final String method, start;
    private final int skip;
    private int seen;
    private final CountDownLatch reached = new CountDownLatch(1), over = new CountDownLatch(1);
    private Hold(String method, String start, int skip) { this.method = method; this.start = start; this.skip = skip; }
    public boolean reached(long seconds) throws InterruptedException { return reached.await(seconds, TimeUnit.SECONDS); }
    /** The answer is never sent. */
    public void drop() { over.countDown(); }
  }

  private final Office office;
  private final int port;
  private final Set<Socket> open = Collections.synchronizedSet(new HashSet<>());
  private final List<String> requests = Collections.synchronizedList(new ArrayList<>());
  private volatile ServerSocket listening;
  private volatile Hold hold;

  public Line(Office office, int port) { this.office = office; this.port = port; }

  /** "POST actions 200", one per answer the office gave, whether the phone heard it or not. */
  public List<String> requests() { synchronized (requests) { return new ArrayList<>(requests); } }
  public int port() { return listening.getLocalPort(); }

  /** Holds the first request like this after `skip` others like it. */
  public Hold holdAnswer(String method, String start, int skip) { return hold = new Hold(method, start, skip); }

  public void up() throws IOException {
    ServerSocket socket = new ServerSocket();
    socket.setReuseAddress(true);
    socket.bind(new InetSocketAddress(InetAddress.getByAddress(new byte[] {127, 0, 0, 1}), port));
    listening = socket;
    thread(() -> {
      while (!socket.isClosed()) {
        try {
          Socket client = socket.accept();
          open.add(client);
          thread(() -> serve(client));
        } catch (IOException closed) { /* down() */ }
      }
    });
  }

  /** From now on every connection is refused, and the open ones are cut. */
  public void down() throws IOException {
    ServerSocket socket = listening;
    if (socket != null) socket.close();
    synchronized (open) { for (Socket s : open) s.close(); }
  }

  private static void thread(Runnable work) {
    Thread t = new Thread(work, "office-line");
    t.setDaemon(true);
    t.start();
  }

  private void serve(Socket client) {
    try (Socket socket = client) {
      InputStream in = new BufferedInputStream(socket.getInputStream());
      String[] first = line(in).split(" ");
      Map<String, String> headers = new HashMap<>();
      for (String h = line(in); !h.isEmpty(); h = line(in)) {
        int colon = h.indexOf(':');
        headers.put(h.substring(0, colon).toLowerCase(java.util.Locale.ROOT), h.substring(colon + 1).trim());
      }
      byte[] body = body(in, headers);
      int mark = first[1].indexOf('?');
      String path = (mark < 0 ? first[1] : first[1].substring(0, mark)).replaceFirst("^/api/v1/", "");
      Map<String, String> query = new HashMap<>();
      if (mark >= 0) for (String pair : first[1].substring(mark + 1).split("&")) {
        String[] kv = pair.split("=", 2);
        query.put(kv[0], URLDecoder.decode(kv[1], "UTF-8"));
      }
      String auth = headers.getOrDefault("authorization", "");
      Office.Reply reply = office.answer(first[0], path, query, auth.startsWith("Bearer ") ? auth.substring(7) : null, body);
      requests.add(first[0] + " " + path + " " + reply.status);

      Hold h = hold;
      if (h != null && h.method.equals(first[0]) && path.startsWith(h.start) && h.seen++ == h.skip) {
        hold = null;
        h.reached.countDown();
        h.over.await(2, TimeUnit.MINUTES);
        return; // the answer is lost
      }
      byte[] json = reply.body.toString().getBytes("UTF-8");
      socket.getOutputStream().write(("HTTP/1.1 " + reply.status + " x\r\ncontent-type: application/json\r\ncontent-length: "
          + json.length + "\r\nconnection: close\r\n\r\n").getBytes("US-ASCII"));
      socket.getOutputStream().write(json);
      socket.getOutputStream().flush();
    } catch (Exception cut) {
      // The phone went away in the middle, or down() did it. Nothing was stored from a half request.
    } finally {
      open.remove(client);
    }
  }

  private static byte[] body(InputStream in, Map<String, String> headers) throws IOException {
    if ("chunked".equalsIgnoreCase(headers.get("transfer-encoding"))) {
      java.io.ByteArrayOutputStream all = new java.io.ByteArrayOutputStream();
      for (int n = Integer.parseInt(line(in).trim(), 16); n > 0; n = Integer.parseInt(line(in).trim(), 16)) {
        all.write(exactly(in, n));
        line(in);
      }
      line(in);
      return all.toByteArray();
    }
    return exactly(in, Integer.parseInt(headers.getOrDefault("content-length", "0")));
  }

  /** A cut request ends here, before the office sees any of it. */
  private static byte[] exactly(InputStream in, int n) throws IOException {
    byte[] all = new byte[n];
    for (int at = 0, got; at < n; at += got) if ((got = in.read(all, at, n - at)) < 0) throw new EOFException();
    return all;
  }

  private static String line(InputStream in) throws IOException {
    StringBuilder text = new StringBuilder();
    for (int c = in.read(); c != '\n'; c = in.read()) {
      if (c < 0) throw new EOFException();
      if (c != '\r') text.append((char) c);
    }
    return text.toString();
  }

  /** On a computer: prints the port and the id of one stop, serves until it is stopped. */
  public static void main(String[] args) throws Exception {
    Office office = new Office();
    String stop = office.addStop("Example Bakery", "Lock the gate", "Read the meter");
    Line line = new Line(office, 0);
    line.up();
    System.out.println(new JSONObject().put("port", line.port()).put("stop", stop));
    Thread.sleep(Long.MAX_VALUE);
  }
}
