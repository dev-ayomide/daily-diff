import { q, json } from "../lib/db.mjs";
import { normalize, ensureRepo, ensureCommits, RepoError } from "../lib/github.mjs";

const STOP = ["with", "from", "into", "when", "that", "this", "update", "fix", "fixes", "add", "remove", "deps", "chore", "feat", "docs", "test", "tests", "release", "version", "merge", "bump", "support", "should", "change", "changes", "using", "make", "allow", "ensure", "handle", "instead", "after", "before", "more", "only", "also", "dependency", "dependencies", "unused", "improve", "refactor", "cleanup", "missing", "correct", "properly", "issue", "every", "without", "begin", "create", "agains", "against", "user", "error", "where", "there", "which", "their", "about", "other", "while", "being", "still", "these", "those", "first", "would", "could", "added", "fixed", "removed", "updated", "unify", "align", "files", "file", "value", "values", "check", "checks", "default", "option", "options", "types", "type", "logic", "code", "tidy"];

export default async (req, context) => {
  const fullName = normalize(`${context.params.owner}/${context.params.repo}`);
  if (!fullName) return json({ error: "That doesn't look like owner/repo." }, { status: 400 });
  try {
    const repo = await ensureRepo(fullName);
    await ensureCommits(repo, new Date("2026-01-01T00:00:00Z"), { maxPages: 30 });
    const log = [];

    const calendar = await q(
      `
      SELECT d::date::text AS day, count(c.id)::int AS commits
      FROM generate_series('2026-01-01'::date, LEAST(current_date, '2026-12-31'::date), interval '1 day') AS d
      LEFT JOIN commits c
        ON c.repo_id = $1 AND c.useful
       AND c.committed_at >= d AND c.committed_at < d + interval '1 day'
      GROUP BY d
      ORDER BY d`,
      [repo.id],
      log,
    );

    const words = await q(
      `
      WITH year AS (
        SELECT word, ndoc FROM ts_stat(format(
          'SELECT tsv FROM commits WHERE useful AND repo_id = %L AND committed_at >= %L', $1::text, '2026-01-01'))
      )
      SELECT to_char(m, 'Mon') AS month, w.word, w.ndoc
      FROM generate_series('2026-01-01'::date, date_trunc('month', current_date)::date, interval '1 month') AS m
      CROSS JOIN LATERAL (
        SELECT s.word, s.ndoc
        FROM ts_stat(format(
          'SELECT tsv FROM commits WHERE useful AND repo_id = %L AND committed_at >= %L AND committed_at < %L',
          $1::text, m::text, (m + interval '1 month')::text)) AS s
        JOIN year USING (word)
        WHERE s.word ~ '^[a-z]{4,12}$' AND NOT (s.word = ANY($2::text[]))
        ORDER BY s.ndoc * ln(1 + 12.0 * s.ndoc / year.ndoc) DESC, s.word
        LIMIT 3
      ) AS w
      ORDER BY m, w.ndoc DESC`,
      [repo.id, [...STOP, ...repo.full_name.split(/[\/._-]/)]],
      log,
    );

    const [streak] = await q(
      `
      WITH days AS (
        SELECT DISTINCT (committed_at AT TIME ZONE 'UTC')::date AS day
        FROM commits WHERE repo_id = $1 AND useful AND committed_at >= '2026-01-01'
      ),
      islands AS (
        SELECT day, day - (ROW_NUMBER() OVER (ORDER BY day))::int AS island FROM days
      )
      SELECT count(*)::int AS days, min(day)::text AS start, max(day)::text AS finish
      FROM islands GROUP BY island ORDER BY count(*) DESC, max(day) DESC LIMIT 1`,
      [repo.id],
      log,
    );

    const people = await q(
      `SELECT author, max(author_avatar) AS avatar, count(*)::int AS commits
       FROM commits WHERE repo_id = $1 AND useful AND committed_at >= '2026-01-01' AND author <> ''
       GROUP BY author ORDER BY commits DESC LIMIT 8`,
      [repo.id],
    );

    const [{ contributors }] = await q(
      `SELECT count(DISTINCT author)::int AS contributors FROM commits
       WHERE repo_id = $1 AND useful AND committed_at >= '2026-01-01' AND author <> ''`,
      [repo.id],
    );

    const puzzles = await q(
      `SELECT p.puzzle_date::text AS day, count(s.id) FILTER (WHERE NOT s.is_demo)::int AS solvers
       FROM puzzles p LEFT JOIN solves s ON s.puzzle_id = p.id
       WHERE p.repo_id = $1 GROUP BY p.id ORDER BY p.puzzle_date`,
      [repo.id],
    );

    const total = calendar.reduce((a, d) => a + d.commits, 0);
    const busiest = calendar.reduce((a, d) => (d.commits > (a?.commits ?? -1) ? d : a), null);
    return json(
      {
        repo: { name: repo.display_name, description: repo.description, stars: repo.stars },
        since: repo.fetched_since,
        total,
        contributors,
        busiest,
        streak,
        calendar,
        words,
        people,
        puzzles,
        sql: log,
      },
      { cache: "public, durable, max-age=1800, stale-while-revalidate=86400" },
    );
  } catch (err) {
    if (err instanceof RepoError) return json({ error: err.message }, { status: err.status });
    console.error(err);
    return json({ error: "Something went wrong." }, { status: 500 });
  }
};

export const config = { path: "/api/year/:owner/:repo" };
