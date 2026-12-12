import { q, json } from "../lib/db.mjs";
import { normalize, RepoError } from "../lib/github.mjs";
import { getPuzzle, publicPuzzle, todayUTC } from "../lib/puzzle.mjs";

export default async (req, context) => {
  const { owner, repo, date: rawDate } = context.params;
  const fullName = normalize(`${owner}/${repo}`);
  if (!fullName) return json({ error: "That doesn't look like owner/repo." }, { status: 400 });
  const today = todayUTC();
  const date = rawDate || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today || date < "2026-01-01") {
    return json({ error: "Puzzles exist for every day of 2026 up to today." }, { status: 400 });
  }
  try {
    const { repo: r, row } = await getPuzzle(fullName, date);
    const [{ n }] = await q(`SELECT count(*)::int AS n FROM solves WHERE puzzle_id = $1 AND NOT is_demo`, [row.id]);
    return json(publicPuzzle(r, row, n), {
      cache: date < today ? "public, durable, max-age=3600, stale-while-revalidate=86400" : "public, durable, max-age=120, stale-while-revalidate=600",
    });
  } catch (err) {
    if (err instanceof RepoError) return json({ error: err.message }, { status: err.status });
    console.error(err);
    return json({ error: "Something went wrong making this puzzle." }, { status: 500 });
  }
};

export const config = { path: ["/api/puzzle/:owner/:repo", "/api/puzzle/:owner/:repo/:date"] };
