import { getDatabase } from "@netlify/database";

let db;
export const pool = () => (db ??= getDatabase()).pool;

// Runs a query and records how long Postgres took, so the UI can show
// "this ran in 4 ms" next to the real SQL.
export async function q(text, params = [], log) {
  const t = performance.now();
  const res = await pool().query(text, params);
  const ms = Math.round((performance.now() - t) * 10) / 10;
  if (log) log.push({ sql: tidy(text), ms, rows: res.rowCount });
  return res.rows;
}

export async function tx(fn) {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

const tidy = (s) =>
  s
    .replace(/^\n+|\s+$/g, "")
    .split("\n")
    .map((l) => l.replace(/^ {4}/, ""))
    .join("\n");

export const json = (data, { status = 200, cache } = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...(cache
        ? { "cache-control": "public, max-age=0, must-revalidate", "netlify-cdn-cache-control": cache }
        : { "cache-control": "no-store" }),
    },
  });

export const env = (k) => (globalThis.Netlify?.env?.get?.(k) ?? process.env[k]) || undefined;
