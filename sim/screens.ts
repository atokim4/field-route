// Uses both sides like a person would, in a real browser (Chrome has to be installed), and saves screenshots.
//   npm run build && npm run screens [-- folder]
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext, type Page } from 'playwright-core'
import { openDemo } from './lib/demo.ts'
import { freePort } from './lib/postgres.ts'

const out = path.resolve(process.argv[2] ?? '.tmp/screens')
await mkdir(out, { recursive: true })
const dir = await mkdtemp(path.join(tmpdir(), 'field-route-screens-'))
const demo = await openDemo(dir, { web: await freePort(), phone: await freePort() })
const browser = await chromium.launch({ channel: process.env.CHROME_PATH ? undefined : 'chrome', executablePath: process.env.CHROME_PATH })
const problems: string[] = []

async function open(context: BrowserContext, name: string): Promise<Page> {
  const page = await context.newPage()
  page.setDefaultTimeout(8_000)
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`${name}: ${m.text()}`) })
  return page
}

async function step(name: string, work: () => Promise<void>) {
  try { await work(); console.log(`ok   ${name}`) } catch (error) {
    process.exitCode = 1
    console.log(`FAIL ${name}\n${(error as Error).message.split('\n').slice(0, 12).join('\n')}`)
  }
}
const count = async (stop: string, kind: string) =>
  (await demo.sql(`SELECT 1 FROM actions WHERE stop_id = $1 AND kind = $2`, [demo.stops.get(stop), kind])).rowCount

async function phoneScreens() {
  const context = await browser.newContext({
    viewport: { width: 412, height: 892 }, deviceScaleFactor: 2, hasTouch: true,
    geolocation: { latitude: 53.5457, longitude: 9.9863, accuracy: 11 }, permissions: ['geolocation'],
  })
  const page = await open(context, 'phone')
  const id = (name: string) => page.getByTestId(name).filter({ visible: true })
  const shot = async (name: string) => {
    await page.evaluate(() => getSelection()?.removeAllRanges()) // a double click selects text, a double tap does not
    await page.screenshot({ path: path.join(out, `phone-${name}.png`) })
  }
  const back = () => page.goBack()

  await step('phone: a wrong PIN is told, the right one opens the route', async () => {
    await page.goto(`http://localhost:${demo.phonePort}`)
    await id('code').fill('CLEO')
    await id('pin').fill('0000')
    await id('signin').click()
    await id('signin-problem').getByText('Wrong code or PIN').waitFor()
    await shot('signin')
    await id('pin').fill(demo.pin)
    await id('signin').click()
    await id('stop-2').waitFor()
    await shot('route')
  })
  await step('phone: a whole stop without a network', async () => {
    demo.preview.setOnline(false)
    await id('stop-2').click()
    await id('checkin').click()
    await id('checkin-result').getByText('Inside').waitFor()
    for (let i = 0; i < 3; i += 1) await id(`check-${i}`).click()
    await id('check-3').dblclick() // a nervous finger
    const chooser = page.waitForEvent('filechooser')
    await id('photo').click()
    await (await chooser).setFiles(path.join(import.meta.dirname, 'demo/filter.jpg'))
    await page.getByLabel('Proof photo').first().waitFor()
    await shot('stop-top')
    await id('signed-by').fill('R. Desk')
    const pad = id('signature-pad')
    await pad.scrollIntoViewIfNeeded()
    const box = (await pad.boundingBox())!
    await page.mouse.move(box.x + 40, box.y + 100)
    await page.mouse.down()
    for (let i = 0; i <= 40; i += 1) await page.mouse.move(box.x + 40 + i * 6, box.y + 90 - 45 * Math.sin(i / 2.2) * (1 - i / 60))
    await page.mouse.up()
    await shot('signature')
    await id('save-signature').click()
    await id('note').fill('Badge reader on floor 4 is broken, reception let me in.')
    await id('save-note').click()
    await id('finish').scrollIntoViewIfNeeded()
    await id('finish').dblclick({ noWaitAfter: true }).catch(() => {}) // the button is gone after the first tap
    await id('closed-where').getByText('Saved on this phone').waitFor()
    await shot('finished-offline')
    assert.equal(await count('Quay Offices, floor 4', 'finish'), 0)
  })
  await step('phone: the waiting screen names everything that is not sent', async () => {
    await back()
    await id('waiting-text').getByText('9 waiting to be sent').waitFor()
    await shot('route-offline')
    await id('waiting-bar').click()
    await id('waiting-count').getByText('9 saved on this phone').waitFor()
    await shot('waiting')
  })
  await step('phone: back online everything goes out, once', async () => {
    demo.preview.setOnline(true)
    await id('send-now').click()
    await id('waiting-count').getByText('Everything is sent').waitFor()
    const kinds = ['checkin', 'check', 'photo', 'signature', 'note', 'finish']
    assert.deepEqual(await Promise.all(kinds.map((k) => count('Quay Offices, floor 4', k))), [1, 4, 1, 1, 1, 1], 'a double tap on the checklist or on finish made a second record')
    await back()
    await id('waiting-text').getByText('Everything is sent').waitFor()
    await shot('route-sent')
  })
  await step('phone: the office changed a stop meanwhile, the worker is told and does it again', async () => {
    demo.preview.setOnline(false)
    await id('stop-3').click()
    const sign = async (name: string) => {
      await id('signed-by').fill(name)
      await id('signature-pad').scrollIntoViewIfNeeded()
      const box = (await id('signature-pad').boundingBox())!
      await page.mouse.move(box.x + 40, box.y + 60)
      await page.mouse.down()
      await page.mouse.move(box.x + 160, box.y + 110, { steps: 8 })
      await page.mouse.up()
      await id('save-signature').click()
      await page.getByText(`Signed by ${name}`).filter({ visible: true }).waitFor()
    }
    await sign('T. Florist')
    await id('finish').click()
    await id('closed-where').getByText('Saved on this phone').waitFor()
    await demo.office('Tulip Florist', { address: '11 Test Lane' })
    demo.preview.setOnline(true)
    await id('check-0').click() // the screen stays open while everything goes out and the new route comes in
    await id('set-aside').waitFor()
    await page.getByText('11 Test Lane').filter({ visible: true }).first().waitFor()
    await id('set-aside').scrollIntoViewIfNeeded()
    await shot('changed-meanwhile')
    await sign('U. Florist')
    await id('finish').click()
    await id('closed-where').getByText('The office has it.').waitFor()
    assert.deepEqual([await count('Tulip Florist', 'signature'), await count('Tulip Florist', 'finish')], [2, 2], 'both signatures and both finishes have to be at the office')
    const { rows } = await demo.sql('SELECT status FROM stops WHERE id = $1', [demo.stops.get('Tulip Florist')])
    assert.equal(rows[0].status, 'done')
  })
  await step("phone: midnight passes, yesterday's open stop stays above the new day's route", async () => {
    await back()
    const tomorrow = new Date(Date.now() + 86_400_000)
    const { rows } = await demo.sql(`INSERT INTO stops SELECT (jsonb_populate_record(s, jsonb_build_object('id', gen_random_uuid(), 'customer', 'Next Morning Ltd', 'route_date', s.route_date + 1, 'position', 1, 'status', 'planned'))).*
      FROM stops s WHERE id = $1 RETURNING id`, [demo.stops.get('Tulip Florist')])
    assert.equal(rows.length, 1)
    await demo.sql('INSERT INTO stop_assignments (stop_id, person_id) SELECT $1, person_id FROM stop_assignments WHERE stop_id = $2', [rows[0].id, demo.stops.get('Tulip Florist')])
    await page.clock.setSystemTime(tomorrow)
    await id('refresh').click()
    await page.getByText('Next Morning Ltd').filter({ visible: true }).waitFor()
    await id('left-over').getByText(demo.date).waitFor()
    await shot('after-midnight')
  })
  await step('phone: two notes and a ready-made reason, the fields hold what belongs in them', async () => {
    await page.getByText('Next Morning Ltd').filter({ visible: true }).click()
    const field = (name: string) => id(name).inputValue()
    for (const text of ['Shutter is down', 'Neighbour has a key']) {
      await id('note').pressSequentially(text)
      await id('save-note').click()
      await page.getByText(text, { exact: true }).filter({ visible: true }).waitFor()
      assert.equal(await field('note'), '', 'a saved note stayed in the field')
    }
    await id('cannot').click()
    const ready = page.getByRole('button', { name: 'No access' }).filter({ visible: true })
    await ready.click()
    assert.equal(await field('reason'), 'No access')
    await id('reason').press('End')
    await id('reason').pressSequentially(', gate locked')
    assert.equal(await field('reason'), 'No access, gate locked')
    await ready.click()
    assert.equal(await field('reason'), 'No access', 'the same reason picked again')
    await id('reason').press('End')
    await id('reason').pressSequentially(' today')
    await id('could-not').click()
    await id('closed-where').getByText('The office has it.').waitFor()
    const { rows } = await demo.sql(`SELECT a.payload FROM actions a JOIN stops s ON s.id = a.stop_id WHERE s.customer = 'Next Morning Ltd' ORDER BY a.seq`)
    assert.deepEqual(rows.map((r) => r.payload.text ?? r.payload.reason), ['Shutter is down', 'Neighbour has a key', 'No access today'])
  })
  await context.close()
}

async function office() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await open(context, 'office')
  const base = `http://localhost:${demo.webPort}`
  const shot = (name: string, fullPage = true) => page.screenshot({ path: path.join(out, `office-${name}.png`), fullPage })
  const stopUrl = (name: string) => `${base}/stops/${demo.stops.get(name)}`
  const signIn = async (code: string) => {
    await page.getByLabel('Code').fill(code)
    await page.getByLabel('PIN').fill(demo.pin)
    await page.getByRole('button', { name: 'Sign in' }).click()
  }
  const route = (name: string) => page.getByRole('region', { name, exact: true })
  const status = (name: string) => page.locator('.page-head .status').getByText(name).waitFor()

  await step('office: signed out, every page and photo asks for the sign-in', async () => {
    const photo = (await demo.sql('SELECT id FROM photos LIMIT 1')).rows[0].id
    assert.equal((await context.request.get(`${base}/photos/${photo}`)).status(), 401, 'a photo was given to nobody')
    for (const p of ['/', '/stops/new', `/stops/${demo.stops.get('Linden Bakery')}`, `/stops/${demo.stops.get('Linden Bakery')}/edit`]) {
      await page.goto(base + p)
      assert.match(page.url(), /\/signin\?next=/, `${p} was shown to nobody`)
    }
  })
  await step('office: a worker is sent to the phone app, a dispatcher goes back to the page asked for', async () => {
    await signIn('ANNA')
    await page.getByText('This code is for the phone app').waitFor()
    assert.equal((await context.cookies()).length, 0, 'a worker got an office cookie')
    await shot('signin', false)
    await signIn('OFFICE')
    await page.getByRole('heading', { name: 'Change Linden Bakery' }).or(page.getByRole('heading', { name: 'Linden Bakery', exact: true })).waitFor()
    const [cookie] = await context.cookies()
    assert.deepEqual([cookie!.httpOnly, cookie!.sameSite], [true, 'Lax'])
    await page.goto(`${base}/signin?next=//example.com`)
    await signIn('OFFICE')
    await page.waitForURL(/\/day\//)
  })
  await step('office: the day shows every route, and what needs a decision', async () => {
    await page.goto(base)
    await page.getByRole('heading', { name: '2 things need your decision' }).waitFor()
    await page.getByText('Ben Example closed it without knowing that the office had given it to Cleo Test').waitFor()
    await route('Anna Sample').getByText('2 of 4 closed').waitFor()
    await shot('day')
    await page.setViewportSize({ width: 390, height: 844 })
    await shot('day-small')
    await page.setViewportSize({ width: 1280, height: 900 })
  })
  await step('office: proof of a finished stop, photos really load', async () => {
    await page.getByRole('link', { name: 'Harbour Dental' }).click()
    await status('Finished by Anna Sample')
    const img = page.locator('.photos img').first()
    await img.scrollIntoViewIfNeeded()
    await page.waitForFunction(() => (document.querySelector('.photos img') as HTMLImageElement | null)?.naturalWidth === 1200)
    await shot('proof')
    await page.goto(stopUrl('Corner Barbers'))
    await page.getByText('it is 3 h fast').first().waitFor()
  })
  await step('office: a conflict is decided by a person, with the proof beside it', async () => {
    await page.goto(stopUrl('Parkside Library'))
    await page.getByText('8 records are kept here').waitFor()
    await shot('conflict')
    await page.setViewportSize({ width: 390, height: 844 })
    await shot('conflict-small')
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.getByLabel('Comment, if you like').fill('The caretaker confirmed it')
    await page.getByRole('button', { name: "Count Ben Example's work" }).click()
    await status('Finished by Ben Example')
    await page.getByText("counted Ben Example's work: The caretaker confirmed it").waitFor()
    await page.getByText('not decided yet').waitFor({ state: 'detached' })
    await shot('decided')
  })
  await step('office: a new stop, with the mistakes named and nothing typed lost', async () => {
    await page.goto(base)
    await route('Ben Example').getByRole('link', { name: 'Add a stop' }).click()
    await page.getByLabel('Customer').fill('Maple Clinic')
    await page.getByLabel('Position', { exact: true }).fill('somewhere')
    await page.getByRole('button', { name: 'Add the stop' }).click()
    await page.getByText('Fill in the address').waitFor()
    await page.getByText('Two numbers like').waitFor()
    assert.equal(await page.getByLabel('Customer').inputValue(), 'Maple Clinic', 'the form was emptied')
    await shot('new-stop')
    await page.getByLabel('Address').fill('2 Example Lane')
    await page.getByLabel('Position', { exact: true }).fill('53.55, 9.99')
    await page.getByLabel('Checklist').fill('Change the filter\n\nRun two litres through')
    await page.getByRole('button', { name: 'Add the stop' }).click()
    await page.getByRole('heading', { name: 'Maple Clinic' }).waitFor()
    await page.getByRole('definition').getByText('Ben Example').waitFor()
  })
  await step('office: move, cancel, put back', async () => {
    await page.getByRole('link', { name: 'Change or move' }).click()
    await page.getByLabel('Worker', { exact: true }).selectOption({ label: 'Cleo Test' })
    await page.getByRole('button', { name: 'Save the change' }).click()
    await page.getByText('changed worker from Ben Example to Cleo Test').waitFor()
    await page.getByRole('button', { name: 'Cancel this stop' }).click()
    await status('Cancelled')
    await page.getByRole('button', { name: 'Put back on the route' }).click()
    await status('Planned')
  })
  await step('office: two dispatchers change the same stop, the second is told and keeps the typing', async () => {
    const second = await open(context, 'office 2')
    await Promise.all([page, second].map((p) => p.goto(`${stopUrl('Nova Print')}/edit`)))
    await page.getByLabel('Time').fill('14:00 to 15:00')
    await page.getByRole('button', { name: 'Save the change' }).click()
    await page.getByText('changed time from').waitFor()
    await second.getByLabel('Time').fill('16:00 to 17:00')
    await second.getByRole('button', { name: 'Save the change' }).click()
    await second.getByText('Someone changed this stop since you opened it').waitFor()
    assert.equal(await second.getByLabel('Time').inputValue(), '16:00 to 17:00')
    await second.close()
  })
  await step('office: the sign-in runs out while typing, the typing stays', async () => {
    await page.goto(`${stopUrl('North Garage')}/edit`)
    await page.getByLabel('What the worker should know').fill('Ring twice')
    await demo.sql(`UPDATE sessions SET expires_at = now() - interval '1 second'`)
    await page.getByRole('button', { name: 'Save the change' }).click()
    await page.getByText('Your sign-in has run out').waitFor()
    const tab = context.waitForEvent('page')
    await page.getByRole('link', { name: 'Sign in again in a new tab' }).click()
    const other = await tab
    await other.getByLabel('Code').fill('OFFICE')
    await other.getByLabel('PIN').fill(demo.pin)
    await other.getByRole('button', { name: 'Sign in' }).click()
    await other.waitForURL(/\/day\//)
    await other.close()
    await page.getByRole('button', { name: 'Save the change' }).click()
    await page.getByRole('definition').getByText('Ring twice').waitFor()
  })
  await step('office: signing out ends the session on the server too', async () => {
    const cookies = await context.cookies()
    await page.getByRole('button', { name: 'Sign out' }).click()
    await page.waitForURL(/\/signin/)
    await context.addCookies(cookies)
    await page.goto(base)
    assert.match(page.url(), /\/signin/, 'the old cookie still works after signing out')
  })
  await context.close()
}

await phoneScreens()
await office()
if (problems.length > 0) { process.exitCode = 1; console.log(`errors in the browser:\n${problems.join('\n')}`) }
await browser.close()
await demo.close()
await rm(dir, { recursive: true, force: true })
process.exit()
