# The Daily Diff — Netlify Unwrapped 2026, Track 2 (Work tools / year in review)

**Live:** https://daily-diff.netlify.app  ·  no login required

## One-liner
A two-minute morning mini-crossword made from your team's commits from yesterday. Solve it and you've read the changelog.

## What it is
Nobody on a team reads the changelog. The Daily Diff turns it into a crossword. Each clue is a real commit message with one word blanked out, so if you finish the grid, you know what shipped. Point it at any public GitHub repo (`/r/owner/repo`) and the whole team gets the same puzzle that day. There's a shared leaderboard and a daily streak, and the result can be copied as an emoji grid for Slack.

**Year in review:** every day of 2026 can be a puzzle. `/year/owner/repo` shows the repo's whole year as a heatmap where each square is a playable crossword, plus words of the month, the longest shipping streak, and who shipped it.

No AI writes anything. Every word comes straight from the team.

## How it uses Netlify Database
Postgres generates the puzzle itself:
- **Word picking runs inside the database.** A generated `tsvector` column with a GIN index covers every commit. `ts_stat()` compares the day's words with the repo's whole history, giving a TF-IDF-style score in SQL that surfaces `migrations` rather than `update`.
- **Clue selection:** `tsv @@ to_tsquery()` in a `LATERAL` join finds the shortest commit for each word.
- **Ranks and streaks:** `RANK()` and `PERCENT_RANK()` window functions, plus a gaps-and-islands query for daily streaks.
- **Year view:** a `generate_series()` calendar, month-by-month `ts_stat()` through `LATERAL`, and gaps-and-islands again for the longest commit streak.
- **Storage:** puzzles are stored as JSONB, one row per repo per day, generated on the first visit, so there's no cron job.
- **Migrations:** they live in `netlify/database/migrations` and apply on deploy. UUID keys make deploy-preview database branches safe.
- **Transparency:** every page has a "Show the SQL" drawer with the real queries that ran and their timings.

## Fair play
Answers never reach the browser: words are checked against SHA-256 hashes, and the server re-verifies the whole grid before a time is recorded. Demo leaderboard entries are labelled "(demo)".

## Stack
Netlify Database (Postgres), Netlify Functions v2, CDN caching through `netlify-cdn-cache-control`, plain HTML/CSS/JS, and the GitHub REST API.

## Try
- Today: `/`
- Any repo: `/r/withastro/astro`
- A past day: `/r/netlify/cli/2026-04-28`
- The year: `/year/netlify/cli`
- How it's built: `/how`
