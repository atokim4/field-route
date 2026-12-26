import XCTest

/// The worker's hands. React Native shows a testID as the accessibility identifier.
/// A button hides the texts inside it, so what the bar on the route says is read from the bar itself.
@MainActor
struct Phone {
  static let wait: TimeInterval = 60
  let app = XCUIApplication(bundleIdentifier: "dev.fieldroute.demo")
  let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")

  func open() {
    app.launch()
    XCTAssertTrue(app.wait(for: .runningForeground, timeout: Phone.wait), "the app did not open")
  }

  /// Ends the process without a tap or a swipe that would tell the app about it first.
  func kill() {
    XCTAssertEqual(app.state, .runningForeground, "the app was not running, so this kill proves nothing")
    app.terminate()
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 15), "the app is still running")
  }

  func element(_ id: String) -> XCUIElement { app.descendants(matching: .any).matching(identifier: id).firstMatch }

  /// Scrolls until it is between the title bar and the keyboard, or can't go any further.
  @discardableResult
  func find(_ id: String) -> XCUIElement {
    let it = element(id)
    XCTAssertTrue(it.waitForExistence(timeout: Phone.wait), "not on the screen: \(id)")
    var before = CGRect.null
    for _ in 0..<24 {
      let screen = app.frame, bar = app.navigationBars.firstMatch, keyboard = app.keyboards.firstMatch
      let top = bar.exists ? bar.frame.maxY : 60
      let bottom = keyboard.exists && keyboard.frame.minY > top ? keyboard.frame.minY - 8 : screen.maxY - 40
      let at = it.frame
      if at.minY >= top - 2 && at.maxY <= bottom + 2 { return it }
      if at == before { break }
      before = at
      // At the very edge, where there is no button and no signature field to touch.
      let x = screen.width * 0.02, middle = (top + bottom) / 2
      let way = max(-0.7 * (bottom - top), min(0.7 * (bottom - top), at.midY - middle))
      drag(CGPoint(x: x, y: middle + way / 2), CGPoint(x: x, y: middle - way / 2))
    }
    XCTFail("\(id) can't be brought into view, it is at \(it.frame)")
    return it
  }

  private func drag(_ from: CGPoint, _ to: CGPoint) {
    let corner = app.coordinate(withNormalizedOffset: .zero)
    corner.withOffset(CGVector(dx: from.x, dy: from.y))
      .press(forDuration: 0.05, thenDragTo: corner.withOffset(CGVector(dx: to.x, dy: to.y)), withVelocity: .default, thenHoldForDuration: 0.2)
  }

  func enabled(_ id: String, _ yes: Bool = true) {
    let done = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == %@", NSNumber(value: yes)), object: element(id))
    XCTAssertEqual(XCTWaiter().wait(for: [done], timeout: 15), .completed, "\(id) should be \(yes ? "enabled" : "disabled")")
  }

  func tap(_ id: String) {
    find(id)
    declineNow() // that sheet can come late, over the next screen
    enabled(id)
    element(id).tap()
  }

  /// Two touches at the same place, as fast as a finger can.
  func tapTwice(_ id: String) {
    find(id)
    enabled(id)
    element(id).doubleTap()
  }

  /// A saved form empties itself, and its button goes grey in the same step in which the record appears above it.
  func savedWith(_ id: String) { enabled(id, false) }

  /// In one burst, faster than any thumb. `slowly` is letter by letter, for tests that are about something else:
  /// what happens to fast typing is the question of testFastTyping.
  func type(_ id: String, _ text: String, secret: Bool = false, slowly: Bool = false) {
    let field = find(id)
    if field.value as? String == text { return }
    field.tap()
    let tip = app.keyboards.buttons["Continue"] // the keyboard introduces itself on a new simulator
    if tip.waitForExistence(timeout: 1) { tip.tap() }
    if slowly { for letter in text { field.typeText(String(letter)) } } else { field.typeText(text) }
    if !secret { XCTAssertEqual(element(id).value as? String, text, "typed into \(id)") }
  }

  func sign(_ id: String) {
    let pad = find(id), before = pad.frame
    // Mostly upwards, the way that would also scroll the page.
    pad.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.9))
      .press(forDuration: 0.3, thenDragTo: pad.coordinate(withNormalizedOffset: CGVector(dx: 0.55, dy: 0.1)))
    XCTAssertEqual(element(id).frame, before, "signing scrolled the page")
  }

  /// Waits for a text like this in the element with this id.
  func read(_ id: String, _ pattern: String) {
    find(id)
    let says = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label MATCHES %@", pattern), object: element(id))
    if XCTWaiter().wait(for: [says], timeout: Phone.wait) != .completed {
      XCTFail("\(id) should say /\(pattern)/ but says: \(element(id).exists ? element(id).label : "nothing")")
    }
  }

  func back() { app.navigationBars.buttons.element(boundBy: 0).tap() }

  /// The question iOS asks over the app. Its apostrophe is a curly one, so only the start is compared.
  func answerSystem(_ start: String) {
    let button = system.alerts.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", start)).firstMatch
    XCTAssertTrue(button.waitForExistence(timeout: 30), "iOS did not ask")
    button.tap()
  }

  private func declineNow() {
    for owner in [app, system] where owner.buttons["Not Now"].exists { owner.buttons["Not Now"].tap() }
  }

  /// iOS may offer to keep the PIN as a password, in a sheet over the app.
  func declinePassword() {
    let end = Date().addingTimeInterval(Phone.wait)
    while Date() < end {
      declineNow()
      if element("waiting-bar").exists && element("waiting-bar").isHittable { return }
      Thread.sleep(forTimeInterval: 0.5)
    }
  }

  /// The first picture in the system's own picker. Its name for a picture has changed between versions of iOS.
  func pickPicture() {
    let known = NSPredicate(format: "identifier == 'PXGGridLayout-Info' OR label BEGINSWITH 'Photo'")
    let picture = app.images.matching(known).firstMatch
    XCTAssertTrue(picture.waitForExistence(timeout: Phone.wait), "no picture to pick")
    // The picker is another process and may still be opening when the first tap arrives.
    for _ in 0..<5 where picture.exists {
      picture.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
      Thread.sleep(forTimeInterval: 2)
    }
    XCTAssertFalse(picture.exists, "the picker is still open")
  }
}
