import { createHash } from "node:crypto";
import { q } from "./db.mjs";
import { ensureRepo, ensureCommits, RepoError } from "./github.mjs";
import { buildCrossword } from "./crossword.mjs";

export const FEATURED = ["netlify/cli", "withastro/astro", "sveltejs/svelte", "vuejs/core", "denoland/deno", "tailwindlabs/tailwindcss"];

// Words that are everywhere in commit messages and make dull answers.
const STOP = [
  "the", "and", "for", "with", "from", "into", "when", "that", "this", "not", "are", "was", "but", "all", "use", "uses", "used",
  "using", "add", "adds", "added", "adding", "fix", "fixes", "fixed", "fixing", "update", "updates", "updated", "remove", "removed",
  "removes", "bump", "deps", "dep", "chore", "feat", "docs", "doc", "test", "tests", "refactor", "style", "perf", "build", "merge",
  "pull", "request", "main", "master", "version", "release", "minor", "patch", "major", "via", "also", "more", "less", "new", "now",
  "only", "some", "should", "can", "will", "has", "have", "had", "its", "it's", "our", "out", "off", "too", "per", "run", "make",
  "makes", "set", "get", "don", "doesn", "isn", "wip", "misc", "typo", "typos", "improve", "improved", "support", "allow", "ensure",
  "handle", "change", "changes", "changed", "instead", "after", "before", "than", "then", "them", "they", "their", "there", "where",
  "which", "while", "would", "could", "about", "over", "under", "again", "into", "onto", "your", "you", "each", "other", "same",
  "both", "any", "one", "two", "first", "last", "back", "just", "like", "still", "what", "why", "how", "who", "does", "did", "done",
  "being", "been", "were", "able", "unused", "properly", "correct", "correctly", "issue", "issues", "case", "cases", "work", "works",
  "working", "missing", "initial", "cleanup", "clean", "move", "moved", "rename", "renamed", "small", "minor", "lint", "format",
  "dependency", "dependencies", "upgrade", "upgraded", "revert", "reverts", "skip", "temp", "todo", "co", "authored", "signed",
];

const DAY = 86400000;
const WINDOWS = [1, 3, 7, 30, 90];

export const todayUTC = () => new Date().toISOString().slice(0, 10);

const hash = (puzzleId, key, answer) => createHash("sha256").update(`${puzzleId}:${key}:${answer}`).digest("hex");

function blank(message, word) {
  message = message.replace(/\s*\((#\d+[, ]*)+\)/g, "").replace(/\s+/g, " ").trim();
  if (message.length < 22 || message.split(" ").length < 4) return null;
  const re = new RegExp(`(^|[^a-z0-9_])(${word})(?![a-z0-9_])`, "gi");
  if (!re.test(message)) return null;
  const out = message.replace(re, (_, pre, w) => `${pre}[[${w.length}]]`);
  if (out.toLowerCase().includes(word)) return null; // e.g. "branches" would give away "branch"
  return out;
}

async function pickWords(repoId, start, end, log) {
  const candidates = await q(
    `
    WITH win AS (
      SELECT word, ndoc FROM ts_stat(format(
        'SELECT tsv FROM commits WHERE useful AND repo_id = %L AND committed_at >= %L AND committed_at < %L',
        $1::text, $2::text, $3::text))
    ),
    history AS (
      SELECT word, ndoc FROM ts_stat(format(
        'SELECT tsv FROM commits WHERE useful AND repo_id = %L', $1::text))
    ),
    total AS (SELECT count(*)::float AS n FROM commits WHERE useful AND repo_id = $1::uuid)
    SELECT win.word,
           win.ndoc     AS in_window,
           history.ndoc AS all_time,
           round((win.ndoc * ln((total.n + 1) / history.ndoc))::numeric, 2) AS score
    FROM win JOIN history USING (word) CROSS JOIN total
    WHERE win.word ~ '^[a-z]{3,9}$'
      AND NOT (win.word = ANY($4::text[]))
    ORDER BY score DESC, win.word
    LIMIT 40`,
    [repoId, start.toISOString(), end.toISOString(), STOP],
    log,
  );
  if (!candidates.length) return { candidates, words: [] };

  const sources = await q(
    `
    SELECT w.word, c.sha, c.message, c.author, c.author_avatar, c.committed_at
    FROM unnest($2::text[]) AS w(word)
    CROSS JOIN LATERAL (
      SELECT sha, message, author, author_avatar, committed_at
      FROM commits
      WHERE repo_id = $1 AND useful
        AND committed_at >= $3 AND committed_at < $4
        AND tsv @@ to_tsquery('simple', w.word)
      ORDER BY length(message)
      LIMIT 4
    ) c`,
    [repoId, candidates.map((c) => c.word), start.toISOString(), end.toISOString()],
    log,
  );

  const used = new Set();
  const usedText = new Set();
  const words = [];
  for (const cand of candidates) {
    // skip near-duplicates like agent/agents or cache/cached
    if (words.some((w) => { const a = w.answer.toLowerCase(), b = cand.word; return (a.startsWith(b) || b.startsWith(a)) && Math.abs(a.length - b.length) <= 2; })) continue;
    const options = sources.filter((s) => s.word === cand.word);
    let chosen = null;
    for (const s of options.filter((s) => !used.has(s.sha))) {
      const norm = s.message.toLowerCase().replace(/[^a-z]+/g, " ").split(" ").filter((t) => t !== cand.word).slice(0, 6).join(" ");
      if (usedText.has(norm)) continue;
      const clue = blank(s.message, cand.word);
      if (clue) {
        chosen = { ...s, clue };
        break;
      }
    }
    if (!chosen) continue;
    used.add(chosen.sha);
    usedText.add(chosen.message.toLowerCase().replace(/[^a-z]+/g, " ").split(" ").filter((t) => t !== cand.word).slice(0, 6).join(" "));
    words.push({
      answer: cand.word.toUpperCase(),
      score: Number(cand.score),
      clue: chosen.clue,
      sha: chosen.sha,
      author: chosen.author,
      avatar: chosen.author_avatar,
      date: chosen.committed_at,
    });
  }
  return { candidates, words };
}

async function generate(repo, date) {
  const log = [];
  const t0 = performance.now();
  const end = new Date(date + "T00:00:00Z");
  const isPast = date < todayUTC();
  await ensureCommits(repo, new Date(end.getTime() - 30 * DAY), { maxPages: isPast ? 25 : 6, log });

  let result = null;
  let windowDays = 1;
  for (const w of WINDOWS) {
    if (w === 90) await ensureCommits(repo, new Date(end.getTime() - 90 * DAY), { maxPages: 25, log });
    const start = new Date(end.getTime() - w * DAY);
    const wlog = [];
    const picked = await pickWords(repo.id, start, end, wlog);
    windowDays = w;
    result = picked;
    result.log = wlog;
    if (picked.words.length >= 7) break;
  }
  if (!result || result.words.length < 3) {
    throw new RepoError("Not enough human-written commits here to make a puzzle. Try a busier repo.", 422);
  }
  const xw = buildCrossword(result.words, `${repo.full_name}:${date}`);
  const [{ n: considered }] = await q(
    `SELECT count(*)::int AS n FROM commits WHERE repo_id = $1 AND useful AND committed_at >= $2 AND committed_at < $3`,
    [repo.id, new Date(end.getTime() - windowDays * DAY).toISOString(), end.toISOString()],
  );
  return {
    data: {
      ...xw,
      considered,
      candidates: result.candidates.slice(0, 12).map((c) => ({ word: c.word, in_window: c.in_window, all_time: c.all_time, score: Number(c.score) })),
      sql: result.log,
    },
    windowDays,
    genMs: Math.round(performance.now() - t0),
  };
}

const DEMO = [
  ["Ada (demo)", 74], ["Grace (demo)", 103], ["Linus (demo)", 141], ["Margaret (demo)", 188], ["Ken (demo)", 262],
];

export async function getPuzzle(fullName, date) {
  const repo = await ensureRepo(fullName);
  let [row] = await q(`SELECT *, puzzle_date::text AS day FROM puzzles WHERE repo_id = $1 AND puzzle_date = $2`, [repo.id, date]);
  if (!row) {
    const { data, windowDays, genMs } = await generate(repo, date);
    [row] = await q(
      `INSERT INTO puzzles (repo_id, puzzle_date, data, window_days, gen_ms)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (repo_id, puzzle_date) DO NOTHING
       RETURNING *, puzzle_date::text AS day`,
      [repo.id, date, data, windowDays, genMs],
    );
    if (!row) [row] = await q(`SELECT *, puzzle_date::text AS day FROM puzzles WHERE repo_id = $1 AND puzzle_date = $2`, [repo.id, date]);
    else if (FEATURED.includes(repo.full_name)) {
      // A few clearly-labelled demo solvers so the leaderboard is never empty.
      await q(
        `INSERT INTO solves (puzzle_id, player_id, name, seconds, is_demo)
         SELECT $1, gen_random_uuid(), d.name, d.secs + (random() * 40)::int, true
         FROM unnest($2::text[], $3::int[]) AS d(name, secs)`,
        [row.id, DEMO.map((d) => d[0]), DEMO.map((d) => d[1])],
      );
    }
  }
  return { repo, row };
}

// What the browser gets before solving: shape, clues and hashes, never answers.
export function publicPuzzle(repo, row, solvers) {
  const d = row.data;
  const strip = (dir) => (w) => ({
    n: w.n,
    row: w.row,
    col: w.col,
    len: w.answer.length,
    clue: w.clue,
    author: w.author,
    avatar: w.avatar,
    date: w.date,
    hash: hash(row.id, `${w.n}-${dir}`, w.answer),
  });
  return {
    id: row.id,
    repo: { name: repo.display_name, description: repo.description, stars: repo.stars },
    date: row.day,
    width: d.width,
    height: d.height,
    grid: d.grid,
    across: d.across.map(strip("across")),
    down: d.down.map(strip("down")),
    windowDays: row.window_days,
    considered: d.considered,
    genMs: row.gen_ms,
    candidates: d.candidates,
    sql: d.sql,
    solvers,
  };
}

export function answersOf(row) {
  const d = row.data;
  const map = (dir) => (w) => ({ key: `${w.n}-${dir}`, n: w.n, dir, answer: w.answer, sha: w.sha, author: w.author, clue: w.clue, date: w.date });
  return [...d.across.map(map("across")), ...d.down.map(map("down"))];
}
