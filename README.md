# Buzzer

A standalone, real-time pub quiz buzzer for in-person games, built with vanilla TypeScript, Vite and Firebase. No user-facing accounts, app installation, question bank or server process are required.

## Quick start (local, free)

Prerequisites: Node.js 22.12+ (Node 24 LTS recommended), npm and a Java 21+ JDK for the Firebase emulators. A Firebase account is **not** needed to run locally.

```sh
npm ci
```

In terminal 1:

```sh
npm run emulators
```

In terminal 2:

```sh
npm run dev
```

Open **http://localhost:5173**. The first emulator startup downloads the emulator JAR. The application defaults to the isolated `demo-buzzer` project and automatically connects to both emulators. The emulator UI is at http://localhost:4000.

### View and test every screen

1. On the landing page, select **Create game**. The browser will open the host lobby (`/host/<game-id>`).
2. Teams is the default mode. Add two or more teams (three are useful for testing elimination). Save any desired settings.
3. Open a **different browser profile or private window for each player**. Regular tabs in the same browser profile share the same anonymous Firebase identity; two tabs are not two players. Join using the displayed code or the invite link, then enter a name and select a team.
4. Click **Open display** in the host lobby to open the read-only display (`/display/<game-id>`). The display can share the same browser profile as the host.
5. Start the game. Players' screens automatically transition from lobby to buzzer.
6. Try simultaneous buzzes. Only one should be accepted; the host and display identify the answering player/team. Other players see only their own status.
7. Test **Incorrect**, **Correct**, **Dismiss buzz**, **Undo last action**, **Next question**, **Restart question**, **Pause / Resume**, and **End game**. With three teams, two incorrect answers should leave the last team answering automatically.
8. Refresh a player or host page; their session should be restored as long as the anonymous identity is retained. Test Leave game on a player device, then join the same game again using its code: the original player, team and score should be restored without entering a name. End the game to see the final leaderboard.

To test from phones on the same Wi-Fi, find your computer's LAN IP (on Ubuntu: `hostname -I`). Open `http://<LAN-IP>:5173` on the host as well as the phones, so generated invite URLs and QR codes use the reachable address. The dev server and emulators bind to all interfaces. Allow TCP 5173, 9000 and 9099 through your local firewall on a trusted private network only. Do **not** expose development emulators to the internet. Full-screen, clipboard and wake lock support varies by browser and may require HTTPS or localhost; link copying has a manual fallback. Sound on the display requires pressing **Enable sound** once due to browser autoplay policies.

| Route | View |
|---|---|
| `/` | Create or join a game |
| `/join?code=123456` | Join by numerical code |
| `/host/<game-id>` | Host lobby, game and results |
| `/player/<game-id>` | Player joining, lobby, buzzer and results |
| `/display/<game-id>` | Read-only lobby, game and results |

Use an actual game ID created by the app; the example code and IDs are placeholders. No cloud configuration is needed for these routes locally.

## Automated checks

```sh
npm test             # pure game-state unit tests
npm run test:rules   # Firebase Emulator rules and concurrent buzzer tests
npm run build        # TypeScript check and Vite production bundle
npm run preview      # preview the latest dist bundle (keep emulators running for demo builds)
```

Stop manually running emulators before `test:rules`, which starts its own isolated test emulator. The emulator data is disposable unless you explicitly use the Firebase CLI's import/export flags.

## Deploy to Firebase Hosting (Spark plan)

Create a **separate** Firebase project for this application. Do not select the portfolio's Firebase project. In the Firebase console:

1. Register a Web app; copy its Web SDK configuration.
2. Enable Anonymous Authentication under Authentication → Sign-in method.
3. Create a Realtime Database (choose a location near your users, such as Europe) in locked mode. Copy its exact database URL.
4. Create/enable Firebase Hosting.
5. Copy `.env.example` to `.env.production.local` (not committed), set `VITE_USE_EMULATORS=false` and fill in all five Firebase Web configuration values. The Web API key is a client identifier, not an admin secret. The security rules protect access; never put service-account keys in the frontend.
6. Run:

```sh
npx firebase login
npx firebase use --add
npm run deploy
```

When prompted, select the **buzzer** project and assign an alias, e.g. `default`. Check the project selected using `npx firebase use` before deploying. The deploy script refuses to deploy without explicit production configuration; it builds the frontend and deploys Hosting and the database rules.

7. From Firebase Hosting, add custom domain `buzzer.dylanpiercy.co.uk`, then add exactly the DNS record(s) specified by Firebase at your existing domain provider. Do not remove or change the portfolio's apex-domain records. Firebase provisions HTTPS. No additional domain purchase is needed.
8. Test a small real-device game before the quiz. On the Spark plan, 10 players + host + display are comfortably below the documented 100 concurrent RTDB connections; actual quota usage depends on traffic.

To keep using the local emulators after configuring production, leave the development configuration at its default (or `VITE_USE_EMULATORS=true` in `.env.local`). Vite loads the production-specific file for builds.

## Implementation notes

- **src/game.ts** — pure game state machine, eligibility, scoring, reversible host actions and results.
- **src/firebase.ts** — anonymous identity, game creation, code reservation, realtime subscriptions, presence, transactions and persistence.
- **src/main.ts** — routes and views for the host, player, display and results, plus QR codes and optional audio/wake lock.
- **src/style.css** — responsive styles.
- **database.rules.json** — deny-by-default rules, scoped reads, host authority and server-validated buzz writes.
- **tests/** — game state and Firebase rule checks.

### Behaviour and design decisions

- The first valid buzzer transaction accepted by Firebase wins; internet latency may affect very close presses. Each new window has a monotonically increasing generation, so delayed transactions cannot win in a later window.
- Incorrect points are a configurable penalty (0 to -100); correct points range from 0 to 100. Scoring is entirely host-controlled. Eliminate on incorrect answer defaults to enabled (including existing games without the setting). If disabled, an incorrect answer still counts towards scores and statistics, but the same player or team can buzz again on the current question. The question continues until a correct answer or a host action advances it.
- Dismiss Buzz records the accepted buzz for buzzing statistics, but does not count as an answer or change scores/eligibility. Restart Question discards all previous attempts in that question; Next Question retains earlier answers but does not award extra points. Undo restores the last host action unless a subsequent buzz has been accepted. Undo is single-level.
- Team points from a final-competitor answer without a buzz belong to the team only (not attributed to an arbitrary individual). Individual contributions credit answers to the accepted buzzer.
- Player names are unique within a game irrespective of case or surrounding whitespace, including disconnected players. Host removal in the lobby releases the name; a player who simply leaves keeps their reservation and rejoining restores their identity. New games use atomic name reservations. Players can change their own name in the lobby or during play, keeping their identity, team, scores and attempts. The previous reservation is released atomically; names are locked once the game ends. Existing games created before this feature can continue with existing players, but cannot accept new players; create a new game to enable name uniqueness.
- Players joining mid-game in individual mode become eligible next question; players joining an existing eligible team may buzz for the team immediately. Settings and roster management are limited to the lobby. Leave game disconnects that browser tab and returns to the home page without deleting player membership, scores or attempts. Rejoining the same room on the same browser profile restores their existing player, even when mid-game joining is disabled. Disconnected competitors remain eligible and count towards the roster; the host can remove absent players in the lobby or advance a question during gameplay. A team is shown as offline only if none of its members are connected.
- A game expires 48 hours after creation. Expired games are denied by read/write rules. Codes can be reclaimed when expired. The host's browser removes its expired games and obsolete code records upon creating a subsequent game; for rooms whose hosts never return, periodically remove expired entries under `games` and `codes` in Firebase Console. Spark has no scheduled Cloud Functions; there is intentionally no automatic server-side purge.
- The invite code grants access to the opaque game URL. Anyone with that URL can read game state (after anonymous authentication), including the display, but only joined competitors can buzz and only the creator can judge. The interface intentionally does not show another player's active buzzer on competitor screens; this is presentation privacy, not cryptographic secrecy. Do not store private question/answer content in game data. The host is the trusted quiz administrator.
- Display is read-only in its UI; opening its URL does not confer permissions. A host using the same browser retains their normal host Firebase identity. The host link is not a transferable credential; losing browser auth storage loses host authority. Use a trustworthy browser and keep its data until the game is over.
- The game is internet-dependent for production. Client-side connection checks disable controls offline; results and writes require Firebase acknowledgement. Screen wake lock and sound are best-effort. Local emulator data is not production data.
- Cloud security should be reviewed and the app tested with your real devices before publishing a broadly accessible public service. No server-side abuse protection or CAPTCHA is included in V1.

