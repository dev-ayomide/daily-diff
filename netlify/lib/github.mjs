import { q, tx, env } from "./db.mjs";

const BOT = /(\[bot\]$|^renovate|^dependabot|^github-actions|^netlify-bot|^release-please|^changeset-bot|^semantic-release)/i;
const NOISE =
  /^(merge (pull request|branch|remote)|revert "|bump |release |releasing |publish |prepare release|update dependency|update (all )?dependencies|chore\((deps|deps-dev|release|main|master)\)|chore: (release|bump|update dependency|update deps)|build\(deps|v?\d+\.\d+\.\d+)/i;

export class RepoError extends Error {
  constructor(message, status = 404) {
    super(message);
    this.status = status;
  }
}

async function gh(path) {
  const headers = { accept: "application/vnd.github+json", "user-agent": "the-daily-diff", "x-github-api-version": "2022-11-28" };
  const token = env("GITHUB_TOKEN");
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`https://api.github.com${path}`, { headers });
  if (res.status === 404) throw new RepoError("We couldn't find that public repo on GitHub.");
  if (res.status === 409) return []; // empty repository
  if (res.status === 403 || res.status === 429) throw new RepoError("GitHub is rate-limiting us right now. Try one of the featured repos.", 503);
  if (!res.ok) throw new RepoError(`GitHub said ${res.status}.`, 502);
  return res.json();
}

export const normalize = (input) => {
  const m = String(input || "")
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
    .replace(/\.git$/, "")
    .match(/^([a-z0-9](?:[a-z0-9-]{0,38}))\/([a-z0-9._-]{1,100})/i);
  return m ? `${m[1]}/${m[2]}` : null;
};

export async function ensureRepo(fullName, log) {
  const key = fullName.toLowerCase();
  const [row] = await q(`SELECT * FROM repos WHERE full_name = $1`, [key], log);
  if (row) return row;
  const info = await gh(`/repos/${fullName}`);
  if (info.private) throw new RepoError("That repo is private.");
  const [ins] = await q(
    `INSERT INTO repos (full_name, display_name, description, stars)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (full_name) DO UPDATE SET stars = EXCLUDED.stars
     RETURNING *`,
    [key, info.full_name, (info.description || "").slice(0, 300), info.stargazers_count],
    log,
  );
  return ins;
}

// Makes sure we hold this repo's commits from `since` up to now. Only goes to
// GitHub for the part we don't have yet, then caches it all in Postgres.
export async function ensureCommits(repo, since, { maxPages = 6, log } = {}) {
  const sinceTime = new Date(since).getTime();
  const haveFrom = repo.fetched_since ? new Date(repo.fetched_since).getTime() : Infinity;
  const fresh = repo.fetched_at && Date.now() - new Date(repo.fetched_at).getTime() < 30 * 60 * 1000;
  const needOlder = sinceTime < haveFrom;
  if (!needOlder && fresh) return { fetched: 0 };

  // Newer commits since our last fetch (or the whole window if we have nothing).
  const from = needOlder ? new Date(sinceTime) : new Date(new Date(repo.fetched_at || since).getTime() - 3 * 3600 * 1000);
  const rows = [];
  let truncated = false;
  for (let page = 1; page <= maxPages; page++) {
    const batch = await gh(`/repos/${repo.display_name}/commits?per_page=100&page=${page}&since=${from.toISOString()}`);
    if (!Array.isArray(batch) || batch.length === 0) break;
    rows.push(...batch);
    if (batch.length < 100) break;
    if (page === maxPages) truncated = true;
  }

  const sha = [], msg = [], author = [], avatar = [], at = [], useful = [];
  for (const c of rows) {
    const first = String(c.commit?.message || "").split("\n")[0].trim().slice(0, 300);
    if (!first) continue;
    const login = c.author?.login || c.commit?.author?.name || "";
    sha.push(c.sha);
    msg.push(first);
    author.push(login.slice(0, 80));
    avatar.push(c.author?.avatar_url ? `${c.author.avatar_url}&s=64` : null);
    at.push(c.commit?.committer?.date || c.commit?.author?.date);
    useful.push(!BOT.test(login) && !NOISE.test(first) && first.length >= 12 && (c.parents?.length ?? 1) < 2);
  }

  // If GitHub cut us off before reaching `since`, we only truly hold commits
  // back to the oldest one we got.
  const oldest = at.length ? at.reduce((a, b) => (a < b ? a : b)) : from.toISOString();
  const heldFrom = needOlder ? (truncated ? oldest : from.toISOString()) : repo.fetched_since || from.toISOString();

  await tx(async (c) => {
    if (sha.length) {
      await c.query(
        `INSERT INTO commits (repo_id, sha, message, author, author_avatar, committed_at, useful)
         SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::timestamptz[], $7::bool[])
         ON CONFLICT (repo_id, sha) DO NOTHING`,
        [repo.id, sha, msg, author, avatar, at, useful],
      );
    }
    await c.query(
      `UPDATE repos SET fetched_at = now(),
         fetched_since = LEAST(COALESCE(fetched_since, $2::timestamptz), $2::timestamptz)
       WHERE id = $1`,
      [repo.id, heldFrom],
    );
  });
  log?.push({ sql: `-- fetched ${sha.length} commits from GitHub and inserted them in one transaction`, ms: 0, rows: sha.length });
  repo.fetched_since = heldFrom;
  repo.fetched_at = new Date().toISOString();
  return { fetched: sha.length };
}
