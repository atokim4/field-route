import XCTest

/// The release build of the app on an iOS simulator, with an office on the same Mac.
/// The first test is the one from Android (phone-test), step by step.
final class OfflineRouteTest: XCTestCase {
  private static let part = 256 * 1024

  override func setUp() { continueAfterFailure = false }

  @MainActor
  func testFinishedOffline_killedWhileSending_everythingArrivesOnce() throws {
    let (phone, office) = try signedInWithARoute("finishedOffline")
    try office.shot("1-route")
    try office.down()
    phone.tap("stop-1")
    phone.tap("check-0")
    phone.tap("check-1")
    phone.type("signed-by", "A. Customer", slowly: true)
    phone.sign("signature-pad")
    phone.tap("save-signature")
    phone.type("note", "Key is with the baker", slowly: true)
    phone.tap("save-note")
    phone.savedWith("save-note")
    phone.tapTwice("finish")
    phone.read("closed-where", "Saved on this phone.*")
    try office.shot("2-finished-offline")
    phone.kill()

    phone.open()
    phone.read("waiting-bar", "5 waiting to be sent.*")
    XCTAssertEqual(try office.stored().entries.count, 0, "nothing can have arrived yet")

    // The second record is stored, its answer never arrives, and the app dies waiting for it.
    phone.tap("waiting-bar")
    phone.read("waiting-count", "5 saved on this phone, not sent yet")
    try office.shot("3-waiting")
    try office.holdAnswer("POST", "actions", skip: 1)
    try office.up()
    phone.tap("send-now")
    XCTAssertTrue(try office.holdReached(), "the app sends when the office is back")
    phone.kill()
    try office.drop()
    XCTAssertEqual(try office.stored().entries.count, 2)

    phone.open()
    phone.read("waiting-bar", "Everything is sent")
    let stored = try office.stored()
    try assertArrived(["check", "check", "signature", "note", "finish"], stored, office)
    XCTAssertEqual(stored.status[office.stop], "done")
    XCTAssertEqual(stored.entries[2].payload["signedBy"], "A. Customer")
    XCTAssertTrue(stored.entries[2].payload["path"]?.contains("L") == true, "the signature has a line in it")
    XCTAssertEqual(stored.entries[3].payload["text"], "Key is with the baker")
    XCTAssertEqual(stored.requests.filter { $0 == "POST actions 200" }.count, 6, "the lost answer was asked for again, and only that one")
    phone.tap("stop-1")
    phone.read("closed-where", "The office has it\\.")
    try office.shot("4-office-has-it")
  }

  @MainActor
  func testSignInRunsOut_workGoesOn_everythingGoesOutAfterTheNext() throws {
    let (phone, office) = try signedInWithARoute("signInRunsOut")
    try office.endSession()
    phone.tap("stop-1")
    phone.tap("check-0")
    phone.type("note", "Signed out in between")
    phone.tap("save-note")
    phone.savedWith("save-note")
    phone.tap("finish")
    phone.read("closed-where", "Saved on this phone.*")
    phone.kill()
    phone.open()
    phone.read("waiting-bar", "3 waiting to be sent.*")
    XCTAssertEqual(try office.stored().entries.count, 0)
    phone.tap("waiting-bar")
    phone.tap("signin-again")
    signIn(phone)
    phone.read("waiting-bar", "Everything is sent")
    try assertArrived(["check", "note", "finish"], office.stored(), office)
  }

  @MainActor
  func testLocationRefused_theStopCanStillBeFinished() throws {
    let (phone, office) = try signedInWithARoute("locationRefused")
    phone.tap("stop-1")
    phone.tap("checkin")
    phone.answerSystem("Don")
    phone.read("problem", "Allow location in the phone settings.*")
    phone.tap("finish")
    phone.read("closed-where", "The office has it\\.")
    let stored = try office.stored()
    try assertArrived(["finish"], stored, office)
    XCTAssertEqual(stored.status[office.stop], "done")
  }

  /// The first run on a Mac failed here twice: "A. Customer" stood in the field as "A.r Custome" and "A. Comerust".
  /// Read twice: what the field shows, and what the office got.
  @MainActor
  func testFastTyping_everyLetterStaysInItsPlace() throws {
    let (phone, office) = try signedInWithARoute("fastTyping")
    let notes = ["A. Customer has the key", "Ring twice, then wait", "Back door, code 4471", "Lift is out of order", "Call before ten, please"]
    phone.tap("stop-1")
    phone.type("signed-by", "A. Customer")
    phone.sign("signature-pad")
    phone.tap("save-signature")
    for note in notes {
      phone.type("note", note)
      phone.tap("save-note")
      phone.savedWith("save-note")
    }
    phone.tap("cannot")
    phone.type("reason", "Nobody opened, the dog was out")
    phone.tap("could-not")
    phone.read("closed-where", "The office has it\\.")
    let entries = try office.stored().entries
    XCTAssertEqual(entries.compactMap { $0.payload["signedBy"] ?? $0.payload["text"] ?? $0.payload["reason"] },
                   ["A. Customer"] + notes + ["Nobody opened, the dog was out"], "typed text at the office")
  }

  /// The picture comes from the photo library: a simulator has no camera.
  @MainActor
  func testPhoto_killedHalfway_arrivesWhole() throws {
    let (phone, office) = try signedInWithARoute("photo")
    try office.down()
    phone.tap("stop-1")
    phone.tap("photo")
    phone.pickPicture()
    phone.read("photo", "Take another photo")
    phone.kill()

    // The first part is stored, its answer never arrives, and the app dies waiting for it.
    try office.holdAnswer("PUT", "photos/", skip: 0)
    try office.up()
    phone.open()
    XCTAssertTrue(try office.holdReached(), "the picture is sent after a restart")
    phone.kill()
    try office.drop()
    phone.open()
    phone.read("waiting-bar", "Everything is sent")

    let stored = try office.stored()
    try assertArrived(["photo"], stored, office)
    let photo = try XCTUnwrap(stored.photos.first)
    XCTAssertTrue(photo.complete, "arrived whole, checked by its hash")
    XCTAssertGreaterThan(photo.size, OfflineRouteTest.part, "one part can't show that it goes on halfway")
    let parts = stored.requests.filter { $0.hasPrefix("PUT photos/") && $0.hasSuffix(" 200") }.count
    XCTAssertEqual(parts, (photo.size + OfflineRouteTest.part - 1) / OfflineRouteTest.part, "no part was sent twice")
  }

  @MainActor
  private func signedInWithARoute(_ test: String) throws -> (Phone, Office) {
    let office = try Office(test: test)
    let phone = Phone()
    phone.open()
    XCTAssertEqual(phone.find("server").value as? String, "http://127.0.0.1:3000")
    signIn(phone)
    phone.find("stop-2")
    return (phone, office)
  }

  @MainActor
  private func signIn(_ phone: Phone) {
    phone.type("code", "TEST-1")
    phone.type("pin", "4711", secret: true)
    phone.tap("signin")
    phone.declinePassword()
  }

  /// Exactly these records of the first stop, in this order, each once.
  private func assertArrived(_ expected: [String], _ stored: Office.Stored, _ office: Office) throws {
    XCTAssertEqual(stored.entries.map(\.kind), expected, "every record arrived once and in order")
    XCTAssertEqual(stored.entries.map(\.seq), Array(1...expected.count))
    XCTAssertEqual(Set(stored.entries.map(\.stopId)), [office.stop])
  }
}
