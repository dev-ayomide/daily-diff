# The Daily Diff

**A two-minute morning crossword made from your team's commits. Solve it and you've read the changelog.**

🥈 **2nd place overall, [Netlify Unwrapped 2026](https://www.netlify.com/unwrapped/showcase/)** · built by [Ayomide Taiwo](https://devayomide.vercel.app/)

▶ **Play:** https://daily-diff.netlify.app · no login required

![The database writes the puzzle](submission/daily-diff-netlify-database.png)

Nobody on a team reads the changelog. The Daily Diff turns it into a crossword. Each clue is a real commit message with one word blanked out. Point it at any public GitHub repo (`/r/owner/repo`) and the whole team gets the same grid that day, with a shared leaderboard, a daily streak and a copyable emoji result for Slack.

**Year in review:** `/year/owner/repo` shows the repo's 2026 as a heatmap where every day is a playable puzzle, plus its words of the month, its longest shipping streak and who shipped it.

No AI writes anything. Every word comes straight from the team, and **Postgres on Netlify Database picks them.**

## How Netlify Database is used

| Step | SQL | Where |
|---|---|---|
| Index every commit message | generated `tsvector` column + GIN index | [`0001_init.sql`](netlify/database/migrations/0001_init.sql) |
| Pick the words | `ts_stat()` over this week vs. all time: TF-IDF inside the database (`storage`, `snapshot`, never `update`) | [`lib/puzzle.mjs`](netlify/lib/puzzle.mjs) |
| Pick each clue | `tsv @@ to_tsquery()` in a `LATERAL` join; the shortest commit wins | [`lib/puzzle.mjs`](netlify/lib/puzzle.mjs) |
| Store the puzzle | JSONB, one row per repo per day, generated on first visit (no cron) | [`lib/puzzle.mjs`](netlify/lib/puzzle.mjs) |
| Rank solvers | `RANK()`, `PERCENT_RANK()` window functions | [`functions/solve.mjs`](netlify/functions/solve.mjs) |
| Daily streaks | gaps-and-islands with `ROW_NUMBER()` | [`functions/solve.mjs`](netlify/functions/solve.mjs) |
| The year | `generate_series()` calendar, month-by-month `ts_stat()` via `LATERAL`, longest commit streak | [`functions/year.mjs`](netlify/functions/year.mjs) |

Every page has a **Show the SQL** drawer listing the real queries that ran for it, with timings. Migrations live in `netlify/database/migrations` and apply on every deploy. UUID keys keep deploy-preview database branches safe.

## Fair play
- Answers never reach the browser. Each word is checked against a SHA-256 hash, and the server re-verifies the whole grid before a time is recorded.
- Stuck players can **get a letter** (+10s) or open the **word bank** (+30s), so anyone can finish and the leaderboard stays honest.
- Demo leaderboard entries are labelled "(demo)".

## Run it locally
```bash
npm install
npx netlify database migrations apply
GITHUB_TOKEN=<optional, raises GitHub's rate limit> npx netlify dev
```

## Stack
Netlify Database (Postgres) · Netlify Functions v2 · CDN caching via `netlify-cdn-cache-control` · plain HTML/CSS/JS · GitHub REST API.

Built for Netlify Unwrapped 2026, Track 2 (work tools / year in review). Not affiliated with GitHub or any repo shown.
