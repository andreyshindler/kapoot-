# Kapoot!

A live, game-based quiz platform. A host puts a game PIN on a big screen, players join from any phone, tablet or laptop, and fast, correct answers score the most points.

## Features

- **Live multiplayer games**: 6-digit game PIN, join link and QR code, a live lobby (remove players, lock the game), a timer on every question, a results chart after each question, a scoreboard and a final podium.
- **Question types**: multiple choice (2–4 answers, one or more correct), true/false and polls (no wrong answers). Each question can have a time limit (5 s–4 min), standard, double or no points, and an optional image.
- **Scoring**: up to 1000 points for a correct answer, depending on speed (a last-second answer still earns 500). Double-points questions are worth up to 2000. Answer streaks add +100 per correct answer in a row, capped at +500.
- **Solo practice**: play any kapoot on your own at your own pace, with a review table and your personal best score.
- **Quiz editor**: create, edit, reorder, duplicate and delete questions. Import and export quizzes as JSON.
- **Reports**: show final standings with accuracy and download a CSV with every player's answer, result, points and time for each question.
- **Reconnects**: if a player's phone or the host's browser refreshes or drops, it rejoins the game where it left off.

## Run it

```bash
npm install
npm start            # http://localhost:3000
```

| Page | URL |
| --- | --- |
| Home / join with PIN | `/` |
| Host a game (your library) | `/host` |
| Create or edit a kapoot | `/create` |
| Player screen | `/play?pin=123456` |
| Solo practice | `/solo?id=<quizId>` |

To play on phones in the same room, open the host screen with the server's LAN address (for example `http://192.168.1.20:3000/host`) so the join link and QR code point to an address the phones can reach. On the host screen, press **Space**, **Enter** or **N** to advance.

### Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `KAPOOT_DATA` | `data/quizzes.json` | Where quizzes are saved |
| `KAPOOT_INTRO_MS` | `4000` | "Get ready" time before each question's answers open |

The first time the app starts, it fills the library from `data/sample-quizzes.json`.

## Tests

```bash
npm test
```

The tests check the scoring rules and quiz validation, and play a full live game (join, answer, reveal, scoreboard, reconnect, podium) over real Socket.IO connections.

## How it works

- `server.js`: Express serves the REST API (`/api/quizzes`, `/api/games/:pin`, `/api/qr`) and static files. Socket.IO runs the live games.
- `lib/games.js`: the game engine. The server owns the game state and the timers, so clients never learn which answer is correct before the reveal.
- `lib/quiz.js`: validates and normalizes quizzes. `lib/store.js`: stores quizzes in a JSON file.
- `public/js/scoring.js`: the scoring rules, shared by the server and solo mode.
- `public/`: plain HTML, CSS and JS with no build step.

Live games are kept in memory, so restarting the server ends any running games (saved quizzes are kept). Run a single instance, or add a shared adapter (for example Redis) before scaling out.
