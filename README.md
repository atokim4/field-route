# Field Route

A phone app for a crew member's daily stops and a server for the office that plans them. Workers check in,
tick a checklist, take photos, get a signature and finish a stop, with or without a network.

The point of this repo is one promise: **what a worker recorded is not lost and not counted twice**, whatever the
network, the phone or the office does in between. The fault runs below try to break that promise.

Everything in it is made up: the company, the people, the addresses.

| | |
|---|---|
| Phone | Expo SDK 58, React Native 0.88, TypeScript, expo-sqlite |
| Server | Next.js 16.5, Postgres 18, no ORM |
| Sync engine | plain TypeScript, no dependencies, the same code in the app and in the fault runs |

![Four phone screens: the route, a stop, what waits to be sent, and a stop the office changed meanwhile](screenshots/phone.png)

![The dispatcher's day: a route per worker, and two stops that need a decision](screenshots/office-day.png)

The phone pictures come from the browser preview of the app, not from a phone.

## Status

Done: the sync engine, the server, the fault runs, the phone screens, the dispatcher's pages, the Android release APK and
the test APK that drives it ([`phone-test`](phone-test)). The release APK has run on one Android 9 emulator (`x86_64`):

| On the emulator | |
|---|---|
| A stop finished offline, app killed, killed again while sending: everything arrives once and in order | passed |
| Photo upload killed halfway: goes on where it stopped, no part twice (picture from a stand-in camera) | passed |
| Sign-in runs out: work goes on, everything goes out after the next sign-in | passed |
| Location refused, then a new day's route comes in: yesterday's stop can still be finished | passed |
| Check-in with a position | skipped: this emulator has no Google Play services, which `expo-location` needs |

**It has not run on a physical phone yet. iOS is neither built nor tested.**

## Look at it

Node 22.18 or later. Postgres comes from npm, there is nothing to install.

```sh
npm install
npm run build      # the server, and the phone app as a browser preview
npm run demo       # a made-up day with three workers, one of them in trouble
```

Then open the dispatcher at `localhost:3000` and the phone app at `localhost:3001`. The codes are printed. One stop is waiting for a decision:
Ben finished it without a network while the office gave it to Cleo.

![Ben's work on a stop that was given to Cleo: the proof, and two answers to choose from](screenshots/office-conflict.png)

## Measured

300 seeded working days, each with one kind of fault or all of them together. Each version was given the same 300 plans and
5,700 recorded things. The phone and the server are real processes, killed with SIGKILL. This app talks to the Next.js production
build on a real Postgres; the simple version has its own small server on the same Postgres.

| Over 300 seeds | This app | Simple version |
|---|--:|--:|
| Things recorded | 5,700 | 5,700 |
| **Lost** | **0** | 147 |
| **Counted twice or more** | **0** | 762 |
| Stops with records in the wrong order | 0 | 189 |
| Office changes overwritten without anyone being told (of 47) | 0 | 47 |

A seed fixes the plan, not the exact moment of a crash, so the simple version's numbers move a little from run to run.

What went wrong in this app's runs: 187 kills of the app, 151 restarts of the server, 600 lost replies, 884 cut requests.
A further 100 seeds (5000 to 5099) also gave 0, 0, 0 and 0. Every seed is in [`sim/results`](sim/results).

Where the simple version's numbers come from, 30 seeds each:

| Fault | Lost | Twice | Stops out of order |
|---|--:|--:|--:|
| Reply lost after the server had saved | 0 | 136 | 0 |
| Upload cut halfway | 0 | 0 | 71 |
| App killed | 0 | 42 | 0 |
| Double tap | 0 | 279 | 0 |
| Server restarted | 0 | 15 | 39 |
| Sign-in expired | 0 | 0 | 25 |
| Cache folder emptied before sending | 68 | 0 | 0 |
| All together | 79 | 290 | 54 |

The two faults not listed gave the simple version none of these three; it overwrote 23 office changes under "stop changed
offline", and sorted by phone time it showed 64 stops in the wrong order under "clock wrong".

**The simple version** ([`sim/simple`](sim/simple)) is a list in storage, sent one by one, removed after a 200. I wrote it for this
comparison and tried to be fair: it saves before it says done, keeps what failed and survives an expired sign-in. It has no
guard against double taps; many real apps grey out the button, so leave that row out if yours does.

One open point: in the very first trial, while this machine was short of memory, one phone still had 10 records waiting when
its 20 seconds were up. They were on the phone, not lost. I kept no log of that trial and it has not happened again; the harness now
prints the last requests if it does.

## How it works

**Record first, then say done.** Every tap becomes a row in SQLite with its own id before the screen changes. A photo is
copied out of the camera's cache folder and hashed in the same step, because Android may empty that folder at any time.
A double tap finds the row of the first tap. What the server would refuse, a note that is too long for example, is refused
before the screen says saved. If Android closes the app while the camera is open, the picture still goes to the stop it was taken for.

**The id is the idempotency key.** The phone repeats a request until it has seen the answer. The server stores the record,
its effect and its answer in one transaction, and gives a repeated id the first answer again, byte for byte.

**Order is a number, not a time.** Records count 1, 2, 3 per stop. The phone does not send past a gap and the server does
not accept one. The phone's clock is stored next to the server's and shown, with the difference, but never sorted by.

**Photos travel in parts, after the records.** On a bad line the office first learns that the job is done. The server says at
which byte to go on, and checks the hash of the whole picture at the end. When a part takes too long, the next ones are smaller,
down to 16 KB. A record or photo that makes the server fail goes behind the others and stays in the queue.

**An expired sign-in stops sending, not working.** The queue waits for the PIN. If somebody else signs in on the same phone,
the first worker's records wait for the first worker.

### When the office changes a stop the worker can't see

| The office… | The worker's record | The stop |
|---|---|---|
| gave it to someone else | kept, held | unchanged until a person decides |
| cancelled it | kept, held | stays cancelled until a person decides |
| changed the address, coordinates or checklist | kept, held if the worker had not seen the change | unchanged until a person decides |
| changed anything else: time, order, day, customer, instructions, size of the check-in circle | applied | as the worker left it |
| already has a finish for it | kept, held | the first finish stands until a person decides |

"Held" means stored in full with a conflict that a dispatcher has to close, either way. No rule throws a record away.
If the stop is still the worker's after that, the phone says that it changed and lets them do it again.
A stop still open at midnight stays on the phone above the new day's route.
The rules are one short function: [`apps/web/src/server/rules.ts`](apps/web/src/server/rules.ts).

## Run the checks

```sh
npm test                       # 58 tests against a real Postgres (59 once phone-test is built)
npm run protections            # takes out 43 protections one by one; each time a named test has to fail
npm run build && npm run screens   # uses both sides in a real Chrome, 16 steps, saves screenshots
npm run faults                 # 300 seeds for this app and 300 for the simple version, needs the build
```

The server on your own Postgres:

```sh
cp apps/web/.env.example apps/web/.env.local     # set DATABASE_URL
node --env-file=apps/web/.env.local apps/web/scripts/migrate.ts
node --env-file=apps/web/.env.local apps/web/scripts/demo-data.ts   # optional: made-up people and stops, prints their PINs
npm run build -w web && npm run start -w web
```

### On a real phone

With JDK 17 and the Android SDK (`JAVA_HOME` and `ANDROID_HOME` set):

```sh
apps/mobile/scripts/build-apk.sh
apps/mobile/scripts/check-apk.sh apps/mobile/android/app/build/outputs/apk/release/app-release.apk
phone-test/build.sh
phone-test/run.sh apps/mobile/android/app/build/outputs/apk/release/app-release.apk
```

Both APKs are signed with the debug key that `expo prebuild` creates, which is fine for trying them or uploading the pair
to Firebase Test Lab and wrong for a store. On an emulator without a usable camera app, run `CAMERA=own phone-test/run.sh …`
(and build with `ABI=arm64-v8a,x86_64` first for an `x86_64` image).

The test APK (`dev.fieldroute.phonetest`) instruments itself rather than the app, so it survives stopping the app with
`am force-stop` mid-upload. Because there is no public server yet, the test APK carries a small local stand-in on
`127.0.0.1` ([`phone-test/server`](phone-test/server)); the release app still refuses plain HTTP for every other host
([`apps/mobile/plugins/with-local-http.cjs`](apps/mobile/plugins/with-local-http.cjs)). After `phone-test/build.sh`,
`npm test` also runs [`sim/test/stand-in.test.ts`](sim/test/stand-in.test.ts), which sends the same 27 requests to the
stand-in and to the real server and checks that every answer matches.

## What this does not show

- The fault runs kill processes, not batteries. SQLite runs with `synchronous = FULL`, which is meant for power loss, but that was not tested.
- The 300 fault runs execute the app's engine in Node with Node's SQLite and file functions. The Android adapters
  (`expo-sqlite`, `expo-file-system`, `expo-secure-store` and `expo/fetch`) are exercised by `phone-test`, so far on one
  Android 9 `x86_64` emulator. A check-in with a real position has not been seen on a device.
- A seed fixes the plan of a run: what is tapped and what goes wrong. The exact moment a process dies also depends on the machine.
- Sending needs the app to be open. There is no background task yet; what waits goes out the next time the app is opened.
- If a phone is lost or wiped before it had a network again, its unsent records are gone.
- Five wrong PINs lock a code for 15 minutes, so somebody who knows a colleague's code can lock them out of signing in.
- There is no page for adding people or changing a PIN. They are rows in one table.
- The phone never deletes photos it has sent.
- Photos are stored in Postgres to keep the demo in one place. A busy system would use object storage.

MIT licensed.
