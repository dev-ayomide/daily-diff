(() => {
  const { FEATURED, esc, fmtDate, sqlBlock } = DD;
  const $ = (s) => document.querySelector(s);
  const m = location.pathname.match(/^\/year\/([^/]+)\/([^/]+)/);
  const repoName = m ? `${m[1]}/${m[2]}` : FEATURED[0];
  $("#navToday").href = `/r/${repoName}`;
  const steps = [...document.querySelectorAll("#steps li")];
  let i = 0;
  const t = setInterval(() => { steps[i++]?.classList.add("on"); if (i > steps.length) clearInterval(t); }, 500);

  fetch(`/api/year/${repoName}`)
    .then((r) => r.json())
    .then((d) => { clearInterval(t); d.error ? error(d.error) : render(d); })
    .catch(() => error("Couldn't reach the server."));

  function error(msg) {
    $("#app").innerHTML = `<div class="error"><h2>Merge conflict</h2><p>${esc(msg)}</p></div>`;
  }

  function render(d) {
    document.title = `${d.repo.name}'s 2026 · The Daily Diff`;
    const puzzleDays = new Set(d.puzzles.map((p) => p.day));
    const counts = d.calendar.map((c) => c.commits).filter(Boolean).sort((a, b) => a - b);
    const q = (p) => counts[Math.floor((counts.length - 1) * p)] || 1;
    const [t1, t2, t3] = [q(0.4), q(0.7), q(0.9)];
    const level = (n) => (n === 0 ? "" : n <= t1 ? "l1" : n <= t2 ? "l2" : n <= t3 ? "l3" : "l4");
    const firstDow = new Date("2026-01-01T12:00:00Z").getUTCDay();
    const today = new Date().toISOString().slice(0, 10);
    const cells = Array.from({ length: firstDow }, () => `<span style="visibility:hidden"></span>`).concat(
      d.calendar.map((c) => {
        const label = `${fmtDate(c.day, { month: "short", day: "numeric" })}: ${c.commits} commit${c.commits === 1 ? "" : "s"}${puzzleDays.has(c.day) ? " · puzzle played" : ""}`;
        return c.day <= today
          ? `<a href="/r/${esc(d.repo.name)}/${c.day}" class="${level(c.commits)} ${puzzleDays.has(c.day) ? "has-puzzle" : ""}" title="${label}" aria-label="${label}"></a>`
          : `<span></span>`;
      }),
    );
    const months = {};
    for (const w of d.words) (months[w.month] ||= []).push(w.word);
    const since = d.since && d.since > "2026-01-02" ? `<p class="kbd-hint">Showing commits since ${fmtDate(d.since.slice(0, 10), { month: "long", day: "numeric" })} (GitHub only lets us read so far back in one go).</p>` : "";

    $("#app").innerHTML = `
      <section class="title-row">
        <div>
          <div class="hunk"><b>@@</b> ${esc(d.repo.name)} · Jan 1 – ${fmtDate(today, { month: "short", day: "numeric" })} · ${d.total.toLocaleString()} human commits <b>@@</b></div>
          <h1>${esc(d.repo.name.split("/")[1])}'s 2026, <em>in puzzles</em></h1>
          <p class="repo-desc">Every square is a day and every day is a crossword. Tap one to play the puzzle made from that day's commits.</p>
        </div>
      </section>

      <div class="year-stats">
        <div class="stat"><b>${d.total.toLocaleString()}</b><span>human-written commits</span></div>
        <div class="stat"><b>${d.contributors}</b><span>people committed</span></div>
        <div class="stat"><b>${d.streak?.days || 0}</b><span>day longest streak${d.streak ? ` · ${fmtDate(d.streak.start, { month: "short", day: "numeric" })}–${fmtDate(d.streak.finish, { month: "short", day: "numeric" })}` : ""}</span></div>
        <div class="stat"><b>${d.busiest?.commits || 0}</b><span>on the busiest day${d.busiest ? ` · ${fmtDate(d.busiest.day, { month: "short", day: "numeric" })}` : ""}</span></div>
      </div>

      <section class="section" style="border-top:0">
        <div class="cal-wrap"><div class="cal">${cells.join("")}</div></div>
        <div class="cal-legend"><span>less</span><span><i style="background:var(--paper-2)"></i><i class="l1" style="background:#c6e8cd"></i><i style="background:#8fd19e"></i><i style="background:#4caf65"></i><i style="background:#1a7f37"></i></span><span>more</span><span><i style="background:var(--merged);border-radius:50%"></i>someone has played this day</span></div>
        ${since}
      </section>

      <section class="section">
        <h3>Words of the month</h3>
        <p class="repo-desc" style="margin:0 0 14px">The words this repo used most that month compared to the rest of its year: <code class="mono">ts_stat()</code> run month by month.</p>
        <div class="months">${Object.entries(months).map(([mo, ws]) => `<div class="month"><b>${mo}</b>${ws.map((w) => `<span>${esc(w)}</span>`).join("")}</div>`).join("")}</div>
      </section>

      <section class="section">
        <h3>Who shipped it</h3>
        <div class="people" style="margin-top:12px">${d.people.map((p) => `<span class="person">${p.avatar ? `<img src="${esc(p.avatar)}" alt="" loading="lazy">` : ""}${esc(p.author)} <small>${p.commits}</small></span>`).join("")}</div>
      </section>

      <section class="section">
        <h3>Other teams' years</h3>
        <div class="chips" style="margin-top:12px">${FEATURED.map((r) => `<a class="chip" href="/year/${r}" ${r === d.repo.name.toLowerCase() ? 'aria-current="true"' : ""}>${r}</a>`).join("")}</div>
      </section>

      <section class="section" style="padding-top:0;border-top:0">${sqlBlock(d.sql, "this whole page is " + d.sql.length + " Postgres queries")}</section>`;
  }
})();
