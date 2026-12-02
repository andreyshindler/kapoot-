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

## Deploy with Docker (VPS)

```bash
git clone <your-repo-url> kapoot && cd kapoot
docker compose up -d --build
docker compose ps          # should show "healthy" after a few seconds
```

- Quizzes are saved in the `kapoot-data` Docker volume (`/data` in the container), so they survive rebuilds and upgrades.
- The container runs as a non-root user, restarts automatically (`restart: unless-stopped`) and has a health check at `/healthz`.
- **Update** to the latest code: `git pull && docker compose up -d --build`. This ends any game that is running at that moment.
- **Logs**: `docker compose logs -f kapoot`
- **Back up quizzes**: `docker compose cp kapoot:/data/quizzes.json ./quizzes-backup.json`

By default `docker-compose.yml` publishes the app only on `127.0.0.1:3000`, so a reverse proxy on the VPS can serve it over HTTPS. To test without a proxy, change the port line to `"3000:3000"` and open `http://<vps-ip>:3000`.

### HTTPS with a reverse proxy

Live games use **WebSockets**, so the proxy must forward `Upgrade` headers.

**Caddy** (gets HTTPS certificates automatically). Put this in `/etc/caddy/Caddyfile`:

```
kapoot.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

**nginx**:

```nginx
server {
    server_name kapoot.example.com;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 1h;
    }
    # listen 443 ssl; ...  (e.g. add with: certbot --nginx -d kapoot.example.com)
}
```

If the proxy runs as another container on a shared Docker network instead, drop the `ports:` section and proxy to `http://kapoot:3000`.

> **Heads-up:** there are no user accounts yet. Anyone who can open the site can create, edit or delete quizzes. Before sharing the address publicly, put a password on the host-side paths. Players only need `/`, `/play`, `/api/games/*`, `/socket.io/*` and the static files, so they are not affected. With Caddy:
>
> ```
> kapoot.example.com {
>     @admin path /host* /create* /solo* /api/quizzes*
>     basic_auth @admin {
>         # generate the hash with: caddy hash-password
>         teacher <paste-hash-here>
>     }
>     reverse_proxy 127.0.0.1:3000
> }
> ```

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
