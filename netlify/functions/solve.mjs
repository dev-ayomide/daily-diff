import { q, json } from "../lib/db.mjs";
import { answersOf } from "../lib/puzzle.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, { status: 405 });
  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Bad JSON" }, { status: 400 });
  }
  const { puzzleId, playerId, entries = {}, reveal } = body;
  if (!UUID.test(puzzleId || "") || !UUID.test(playerId || "")) return json({ error: "Bad ids" }, { status: 400 });

  const [row] = await q(
    `SELECT p.id, p.data, p.puzzle_date::text AS day, r.display_name
     FROM puzzles p JOIN repos r ON r.id = p.repo_id WHERE p.id = $1`,
    [puzzleId],
  );
  if (!row) return json({ error: "No such puzzle" }, { status: 404 });

  const answers = answersOf(row).map((a) => ({ ...a, url: `https://github.com/${row.display_name}/commit/${a.sha}` }));
  if (reveal) return json({ answers, revealed: true });

  // Hints: one letter of one word, or the shuffled word bank. The client adds a time penalty.
  if (body.hint === "letter") {
    const a = answers.find((x) => x.key === body.key);
    const i = Number(body.index);
    if (!a || !(i >= 0 && i < a.answer.length)) return json({ error: "Bad hint" }, { status: 400 });
    return json({ letter: a.answer[i] });
  }
  if (body.hint === "bank") {
    const bank = answers.map((a) => a.answer.toLowerCase()).sort();
    return json({ bank });
  }

  const wrong = answers.filter((a) => String(entries[a.key] || "").toUpperCase() !== a.answer).map((a) => a.key);
  if (wrong.length) return json({ wrong }, { status: 400 });

  const seconds = Math.max(5, Math.min(86400, Math.round(Number(body.seconds) || 0)));
  const name = String(body.name || "").replace(/[^\p{L}\p{N} ._'-]/gu, "").trim().slice(0, 24) || null;
  const checks = Math.max(0, Math.min(999, Number(body.checks) || 0));
  const log = [];

  await q(
    `INSERT INTO solves (puzzle_id, player_id, name, seconds, checks)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (puzzle_id, player_id) DO UPDATE SET name = COALESCE(EXCLUDED.name, solves.name)`,
    [puzzleId, playerId, name, seconds, checks],
  );

  const [me] = await q(
    `
    SELECT seconds, rank, total, faster_than
    FROM (
      SELECT player_id, seconds,
             RANK()         OVER (ORDER BY seconds)      AS rank,
             COUNT(*)       OVER ()                      AS total,
             PERCENT_RANK() OVER (ORDER BY seconds DESC) AS faster_than
      FROM solves
      WHERE puzzle_id = $1
    ) ranked
    WHERE player_id = $2`,
    [puzzleId, playerId],
    log,
  );

  const [streak] = await q(
    `
    WITH days AS (
      SELECT DISTINCT (created_at AT TIME ZONE 'UTC')::date AS day
      FROM solves WHERE player_id = $1
    ),
    islands AS (
      SELECT day, day - (ROW_NUMBER() OVER (ORDER BY day))::int AS island
      FROM days
    )
    SELECT count(*)::int AS current, min(day)::text AS since
    FROM islands
    GROUP BY island
    HAVING max(day) >= (now() AT TIME ZONE 'UTC')::date - 1
    ORDER BY max(day) DESC
    LIMIT 1`,
    [playerId],
    log,
  );

  const board = await q(
    `SELECT COALESCE(name, 'anonymous') AS name, seconds, is_demo, player_id = $2 AS me
     FROM solves WHERE puzzle_id = $1 ORDER BY seconds, created_at LIMIT 10`,
    [puzzleId, playerId],
  );

  return json({
    answers,
    seconds: me.seconds,
    rank: Number(me.rank),
    total: Number(me.total),
    fasterThan: Math.round(Number(me.faster_than) * 100),
    streak: streak?.current || 1,
    leaderboard: board,
    sql: log,
  });
};

export const config = { path: "/api/solve" };
