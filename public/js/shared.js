window.DD = (() => {
  const FEATURED = ["netlify/cli", "withastro/astro", "sveltejs/svelte", "vuejs/core", "denoland/deno", "tailwindlabs/tailwindcss"];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const store = {
    get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const player = () => {
    let id = store.get("dd-player");
    if (!id) { id = crypto.randomUUID(); store.set("dd-player", id); }
    return id;
  };
  const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  const fmtDate = (iso, opts = { weekday: "short", month: "short", day: "numeric" }) =>
    new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
  const toast = (t) => {
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = t;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2400);
  };

  // Tiny SQL highlighter for the "show the SQL" drawers.
  const KW = /\b(SELECT|FROM|WHERE|AND|OR|NOT|JOIN|LEFT|CROSS|LATERAL|ON|AS|WITH|GROUP BY|ORDER BY|LIMIT|OVER|DESC|ASC|DISTINCT|INSERT|INTO|VALUES|CONFLICT|DO|UPDATE|SET|RETURNING|HAVING|FILTER|USING|ANY|BETWEEN|LEAST|COALESCE|interval)\b/g;
  const FN = /\b(ts_stat|format|ln|round|count|min|max|RANK|PERCENT_RANK|ROW_NUMBER|COUNT|generate_series|to_tsquery|unnest|date_trunc|to_char|now|length)\b(?=\()/g;
  function highlight(sql) {
    return esc(sql)
      .replace(/(--[^\n]*)/g, '<span class="cm">$1</span>')
      .replace(/(&#39;[^&]*?&#39;)/g, '<span class="str">$1</span>')
      .replace(FN, '<span class="fn">$1</span>')
      .replace(KW, '<span class="kw">$1</span>');
  }
  const sqlBlock = (items, title) =>
    items?.length
      ? `<details class="sql"><summary>Show the SQL <b>${esc(title)}</b></summary><div class="sql-list">${items
          .map(
            (s) => `<div class="sql-item"><header><span>Postgres · Netlify Database</span><span><b>${s.ms} ms</b> · ${s.rows} row${s.rows === 1 ? "" : "s"}</span></header><pre class="code">${highlight(s.sql)}</pre></div>`,
          )
          .join("")}</div></details>`
      : "";

  return { FEATURED, esc, store, player, fmtTime, fmtDate, toast, highlight, sqlBlock };
})();
