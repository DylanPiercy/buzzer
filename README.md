# Buzzer

A standalone, real-time pub quiz buzzer for in-person games, built with vanilla TypeScript, Vite and Firebase. No user-facing accounts, app installation, question bank or server process are required.

## Quick start (local, free)

Prerequisites: Node.js 26 LTS, npm and a Java 25+ JDK for the Firebase emulators. A Firebase account is **not** needed to run locally.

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

### Local network access

To use Buzzer on phones or other devices connected to the same local network, find your computer's LAN IP (on Ubuntu: `hostname -I`). Open `http://<LAN-IP>:5173` on the host and other devices, so generated invite URLs and QR codes use the reachable address. The dev server and emulators bind to all interfaces. Allow TCP 5173, 9000 and 9099 through your local firewall on a trusted private network only. Do **not** expose development emulators to the internet.

Full-screen, clipboard and wake lock support varies by browser and may require HTTPS or localhost; link copying has a manual fallback. Sound on each display is requested by default, including while opening or pairing the display. If browser autoplay policy blocks it, the first interaction or **Enable sound** unlocks audio. The button shows **Disable sound** only when the audio context is actually running; manually disabling it stops audio without changing the host or other displays, and other interactions do not re-enable it. Opening a new display session defaults to sound on.

### Screen routes

| Route | View |
|---|---|
| `/` | Create, join or open a display |
| `/join?code=123456` | Join by numerical code |
| `/host/<game-id>` | Host lobby, game and results |
| `/stats/<game-id>` | Host’s read-only game statistics |
| `/player/<game-id>` | Player joining, lobby, buzzer and results |
| `/display` | Generate a TV pairing QR code (default) |
| `/display-code` | Open a display using the six-digit game code |
| `/pair-display` | Alias for the default display QR screen |
| `/pair/<token>` | Host-only display pairing confirmation |
| `/display/<game-id>` | Read-only lobby, game and results |

Use an actual game ID created by the app; the example code and IDs are placeholders. No cloud configuration is needed for these routes locally. Regular tabs within the same browser profile share one anonymous Firebase identity; use separate browser profiles or devices for distinct players.

### Pair a TV or projector

Open Buzzer on the TV and select **Open a display** to show the pairing QR code. On the host lobby or live game screen, select **Scan display QR**, grant camera permission and point the camera at the TV. A valid QR code automatically connects the TV to the currently hosted game without leaving the host screen. If the camera is unavailable, choose **Enter game code instead** on the TV. Camera access requires HTTPS or localhost. The system camera can also open the QR link in the same hosting browser, where the host can select their game. Only the authenticated owner of an active game can confirm pairing. The QR token is randomly generated, single-use, and expires after five minutes. The TV can also open the display using the six-digit game code.

Pairing needs no native TV app or casting service; the TV browser must support the website and Firebase.

Hosts can see and remove connected displays in the lobby, during play and on the final results screen. Each display is numbered per game, and **Leave display** or host removal returns the screen to the homepage without changing players or scores. Offline displays disappear from the connected list and reconnect automatically when possible. Removed screens can join again using the normal display flow; removal is not an access ban. Small offline/removed display records remain until normal game expiry to avoid reusing display numbers.

## Automated checks

```sh
npm test             # game-state and recent-history unit tests
npm run test:rules   # Firebase Emulator rules, concurrent buzzes and unique player and team names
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

The Firebase Hosting aliases `buzzer-webapp.web.app` and `buzzer-webapp.firebaseapp.com` automatically redirect to `https://buzzer.dylanpiercy.co.uk`, preserving paths, query parameters and fragments. The redirect runs before Firebase initialises. Localhost, LAN development and other hostnames are unaffected. Anonymous sessions created on an alias before this change do not transfer to the custom domain.

To keep using the local emulators after configuring production, leave the development configuration at its default (or `VITE_USE_EMULATORS=true` in `.env.local`). Vite loads the production-specific file for builds.

## Implementation notes

- **src/history.ts** — recent-game eligibility and local history filtering.
- **src/game.ts** — pure game state machine, eligibility, scoring, reversible host actions and results.
- **src/firebase.ts** — anonymous identity, game creation, join-code, player-name and team-name reservations, player name and team changes, realtime subscriptions, presence, transactions and persistence.
- **src/main.ts** — routes and views for the host, player, display and results, plus QR codes and optional audio/wake lock.
- **src/style.css** — responsive styles, LifeLoom-inspired colour tokens, light/dark themes and tactile buzzer states.
- **database.rules.json** — deny-by-default rules, scoped reads, host authority, unique player- and team-name reservations and server-validated buzz writes.
- **tests/** — game-state, recent-history and Firebase rule checks.

### Behaviour and design decisions

- The first valid buzzer transaction accepted by Firebase wins; internet latency may affect very close presses. The winning player’s phone gives a brief vibration on supported browsers only after the transaction succeeds. Other players, rejected buzzes and restored game snapshots do not trigger vibration. Unsupported or restricted devices continue normally. Each new window has a monotonically increasing generation, so delayed transactions cannot win in a later window.
- Incorrect points are a configurable penalty (0 to -100); correct points range from 0 to 100. Scoring is entirely host-controlled. Eliminate on incorrect answer defaults to enabled (including existing games without the setting). If disabled, an incorrect answer still counts towards scores and statistics, but the same player or team can buzz again on the current question. Correct and incorrect judgements lock every buzzer and show a persistent result on the host and display. After a correct answer, the host selects Next question; after an incorrect answer, the host selects Reopen buzzers (or Continue to final competitor if only one remains). If everyone is eliminated, the host selects Next question. The host can also skip a question or restart it; Dismiss Buzz continues immediately without a judgement result.
- Answer countdown defaults to Off; the host can choose an integer duration from 3–15 seconds in game settings before or during the quiz. Changes affect the next buzz; an accepted buzz retains its original duration even if the timer is disabled. An accepted buzz starts a countdown based on a Firebase server timestamp. The host, display and answering player/team see the remaining time. With Countdown sound effects enabled, the host and display play increasingly urgent ticks and a cartoon explosion at zero. At zero the UI shows Time is up, but the answer remains pending until the host selects Correct, Incorrect or Dismiss Buzz; no automatic scoring or elimination occurs. Pause freezes the timer and resume continues it. The timer does not apply to the final competitor when no buzz is required.
- The host and display show a separate Question time stopwatch. It accumulates time only while buzzers are open, freezes immediately at each accepted buzz and resumes when buzzers reopen. Judgement screens, manual pauses, the optional answer countdown and final-competitor answers without a buzz do not add time. Correct answers, all-incorrect questions and skips save the elapsed time; Restart question discards it, and Undo restores the previous timing. Results include fastest and slowest correct questions, average correct answer time and a per-question timing table (including unanswered and skipped questions). A game already in progress when the timing feature is deployed starts recording at its next new or restarted question; earlier questions have no invented times.
- Dismiss Buzz records the accepted buzz for buzzing statistics, but does not count as an answer or change scores/eligibility. Restart Question discards all previous attempts in that question; Next Question retains earlier answers but does not award extra points. Undo restores the last host action unless a subsequent buzz has been accepted. Undo reverses a judgement even after continuing, until another buzz has been accepted; otherwise Undo is single-level.
- Team points from a final-competitor answer without a buzz belong to the team only (not attributed to an arbitrary individual). Individual contributions credit answers to the accepted buzzer.
- Player names are unique within a game irrespective of case or surrounding whitespace, including disconnected players. Host removal in the lobby releases the name; a player who simply leaves keeps their reservation and rejoining restores their identity. New games use atomic name reservations. Players can change their own name in the lobby, keeping their identity and team. The previous name reservation is released atomically. In team mode, players can also select another existing team in the lobby. Both controls disappear and Firebase rejects changes once play starts (including for mid-game joiners). Existing games created before this feature can continue with existing players, but cannot accept new players; create a new game to enable name uniqueness.
- Team names are unique within each game, irrespective of case or surrounding whitespace. Hosts can rename teams in the lobby; renaming or deleting a team releases its old name atomically. Team and player names have separate namespaces. Games created before team-name reservations remain playable, but create a new game to manage teams with the new validation.
- When Allow new players to join during the game is off, new players are rejected by both the join form and Firebase rules once the game starts. Invite cards are hidden from both live host and display screens, but the game code stays in the heading. Lobby invites and read-only display connections remain available. When mid-game joining is enabled, players joining in individual mode become eligible next question; players joining an existing eligible team may buzz for the team immediately. The host can use Edit game settings during the quiz to change every setting except game mode. Game mode and roster management remain restricted to the lobby. Settings save automatically as they change; game mode updates immediately for joining players before start. Scoring and elimination changes affect future judgements, not past attempts. Host game controls are unavailable while settings are invalid or waiting to save. Leave game disconnects that browser tab and returns to the home page without deleting player membership, scores or attempts. Rejoining the same room on the same browser profile restores their existing player, even when mid-game joining is disabled. Disconnected competitors remain eligible and count towards the roster; the host can remove absent players in the lobby or advance a question during gameplay. A team is shown as offline only if none of its members are connected.
- Closing an unstarted lobby (Close game, the homepage link or browser Back) requires confirmation while online. The host deletes the lobby and releases its PIN atomically; connected players and displays return home. Refreshing, closing the browser or losing connectivity does not immediately close a lobby: Create game resumes an existing unstarted lobby owned by the same browser, unless it has timed out. Started games and their statistics are not deleted by this action. Recent games are stored in the host’s browser and appear only after another player joins or the game starts. View stats opens a read-only view of the current or final leaderboard; Delete removes the entry from history only, without affecting other devices or the game itself. Hidden and unused rooms are still tracked for expiry cleanup.
- New games close logically after 30 minutes without meaningful activity (accepted buzzes, host controls, settings or roster changes) or after 5 minutes with no connected host or players. Display connections do not count; the offline timer starts when Firebase detects the final participant disconnecting. Firebase rules reject late actions and reconnections and permit stale PINs to be reclaimed even when nobody is online. Connected clients check expiry and return to the homepage; the host can still view results for a started game. Unstarted lobbies are deleted on the next cleanup attempt, and started games remain readable for the existing 48-hour history window. No scheduled Cloud Functions or Blaze plan is required. With no browser connected, physical deletion happens only when a client next accesses or reclaims the room/PIN; periodically remove older expired records in Firebase Console. Rooms created before this update retain their original 48-hour expiry policy. Deploy between quizzes and refresh all devices.
- Display pairing tickets are stored under `displayPairs`. The requesting TV deletes its ticket after pairing, cancellation, expiry or disconnect; any abandoned records cannot be claimed after five minutes and may be removed manually. The invite code grants access to the opaque game URL. Anyone with that URL can read game state (after anonymous authentication), including the display, but only joined competitors can buzz and only the creator can judge. The interface intentionally does not show another player's active buzzer on competitor screens; this is presentation privacy, not cryptographic secrecy. Do not store private question/answer content in game data. The host is the trusted quiz administrator.
- The display groups players into separate team cards in the lobby, lists members beneath each team in the live game, and keeps the team leaderboard team-only. Final results also include a separate individual-contributions table. The host can independently enable or disable Buzzer sound, Countdown sound effects, Game sound effects and Display animations before or during the quiz (all on by default). Buzzer and countdown sounds play on the host and display; game-show sounds and animations are display-only, and player devices remain silent. The display celebrates correct answers with confetti and synthesised applause, incorrect answers with a comic horn, reopening and starting with chimes, and the winner with fireworks. Effects run on new live events, not initial snapshots or undo. Reduced-motion preferences suppress transient animations; scoring and countdown judgement are unaffected. Light and dark themes are saved locally per browser.
- Display is read-only in its UI; opening its URL does not confer permissions. A host using the same browser retains their normal host Firebase identity. The host link is not a transferable credential; losing browser auth storage loses host authority. Use a trustworthy browser and keep its data until the game is over.
- The game is internet-dependent for production. A connection indicator shows connection loss, automatic reconnection, room synchronisation and a short restored confirmation. Buzzing and host actions remain unavailable until a new room snapshot arrives; the last known game is displayed in the meantime. Identity, team membership and scores survive reconnects. Results and writes require Firebase acknowledgement. Screen wake lock and sound are best-effort. Local emulator data is not production data.
- Cloud security should be reviewed and the app tested with your real devices before publishing a broadly accessible public service. No server-side abuse protection or CAPTCHA is included in V1.

