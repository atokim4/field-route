import Foundation

/// The office on the Mac (`server/Control.java`), as the test sees it.
struct Office {
  struct Problem: Error, CustomStringConvertible { let description: String }
  struct Entry: Decodable { let id: String, stopId: String, seq: Int, kind: String, payload: [String: String] }
  struct Photo: Decodable { let size: Int, received: Int, complete: Bool }
  struct Stored: Decodable { let entries: [Entry], photos: [Photo], status: [String: String], requests: [String] }

  let stop: String

  /// Installs the app again, so nothing of an earlier test is left, and opens a new office with two stops.
  init(test: String) throws {
    struct Reply: Decodable { let stop: String }
    stop = try JSONDecoder().decode(Reply.self, from: Office.ask("/fresh?test=\(test)")).stop
  }

  /// "No network": the office can't be reached. The simulator's own network stays as it is.
  func down() throws { _ = try Office.ask("/down") }
  func up() throws { _ = try Office.ask("/up") }
  func endSession() throws { _ = try Office.ask("/end-session") }
  func shot(_ name: String) throws { _ = try Office.ask("/shot?name=\(name)") }
  func stored() throws -> Stored { try JSONDecoder().decode(Stored.self, from: Office.ask("/stored")) }

  /// Stores the first request like this after `skip` others, and keeps the answer back.
  func holdAnswer(_ method: String, _ start: String, skip: Int) throws {
    _ = try Office.ask("/hold?method=\(method)&start=\(start)&skip=\(skip)")
  }
  func holdReached() throws -> Bool {
    struct Reply: Decodable { let reached: Bool }
    return try JSONDecoder().decode(Reply.self, from: Office.ask("/held")).reached
  }
  /// The answer that was kept back is never sent.
  func drop() throws { _ = try Office.ask("/drop") }

  /// A plain socket: URLSession in a test runner has its own rules about http.
  static func ask(_ path: String) throws -> Data {
    let s = socket(AF_INET, streamType, 0)
    guard s >= 0 else { throw Problem(description: "no socket") }
    defer { close(s) }
    var limit = timeval(tv_sec: 150, tv_usec: 0)
    setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &limit, socklen_t(MemoryLayout<timeval>.size))
    var address = sockaddr_in()
    address.sin_family = sa_family_t(AF_INET)
    address.sin_port = UInt16(38128).bigEndian
    address.sin_addr.s_addr = inet_addr("127.0.0.1")
    let connected = withUnsafePointer(to: &address) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(s, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
    }
    guard connected == 0 else { throw Problem(description: "the office on the Mac is not running, start the tests with run.sh") }
    let request = Array("GET \(path) HTTP/1.0\r\n\r\n".utf8)
    guard send(s, request, request.count, 0) == request.count else { throw Problem(description: "could not ask \(path)") }
    var all = Data()
    var some = [UInt8](repeating: 0, count: 65_536)
    while true {
      let n = recv(s, &some, some.count, 0)
      if n < 0 { throw Problem(description: "no answer to \(path)") }
      if n == 0 { break }
      all.append(contentsOf: some[0..<n])
    }
    guard let blank = all.range(of: Data("\r\n\r\n".utf8)) else { throw Problem(description: "half an answer to \(path)") }
    let body = all[blank.upperBound...]
    guard String(decoding: all.prefix(12), as: UTF8.self).hasSuffix(" 200") else {
      throw Problem(description: "\(path): \(String(decoding: body, as: UTF8.self))")
    }
    return Data(body)
  }

  #if canImport(Darwin)
  private static let streamType = SOCK_STREAM
  #else
  private static let streamType = Int32(SOCK_STREAM.rawValue)
  #endif
}
