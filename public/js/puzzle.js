(() => {
  const { FEATURED, esc, store, player, fmtTime, fmtDate, toast, sqlBlock } = DD;
  const $ = (s, el = document) => el.querySelector(s);
  const app = $("#app");

  // ---------- route ----------
  const m = location.pathname.match(/^\/r\/([^/]+)\/([^/]+)(?:\/(\d{4}-\d{2}-\d{2}))?\/?$/);
  const repoName = m ? `${m[1]}/${m[2]}` : FEATURED[0];
  const dateParam = m?.[3] || null;
  if (!m || !dateParam) $("#navToday")?.setAttribute("aria-current", "page");
  $("#navYear").href = `/year/${repoName}`;

  // ---------- state ----------
  let P, words = [], byCell = new Map(), saved;
  let entries = {}, solved = new Set(), revealed = false, finished = false;
  let hints = 0, bank = null, hinted = new Set();
  let cur = { r: 0, c: 0, dir: "across" };
  let elapsed = 0, ticking = null, lastTick = 0, started = false;

  // loading steps animation
  const steps = [...document.querySelectorAll("#steps li")];
  let stepI = 0;
  const stepTimer = setInterval(() => { steps[stepI]?.classList.add("on"); stepI++; if (stepI > steps.length) clearInterval(stepTimer); }, 380);

  async function load() {
    const url = `/api/puzzle/${repoName}${dateParam ? "/" + dateParam : ""}`;
    let res, data;
    try {
      res = await fetch(url);
      data = await res.json();
    } catch {
      data = { error: "Couldn't reach the server. Check your connection and try again." };
    }
    clearInterval(stepTimer);
    if (!res?.ok || data.error) return renderError(data.error || "Something went wrong.");
    P = data;
    setup();
    render();
  }

  function setup() {
    words = [];
    for (const dir of ["across", "down"]) {
      for (const w of P[dir]) {
        const cells = Array.from({ length: w.len }, (_, i) => (dir === "across" ? [w.row, w.col + i] : [w.row + i, w.col]));
        const word = { ...w, dir, key: `${w.n}-${dir}`, cells };
        words.push(word);
        for (const [r, c] of cells) {
          const k = r + "," + c;
          if (!byCell.has(k)) byCell.set(k, {});
          byCell.get(k)[dir] = word;
        }
      }
    }
    saved = store.get(`dd-${P.id}`, {});
    entries = saved.entries || {};
    solved = new Set(saved.solved || []);
    revealed = !!saved.revealed;
    elapsed = saved.elapsed || 0;
    hints = saved.hints || 0;
    bank = saved.bank || null;
    hinted = new Set(saved.hinted || []);
    finished = !!saved.result || revealed;
    const first = words.find((w) => w.dir === "across") || words[0];
    cur = { r: first.row, c: first.col, dir: first.dir };
    document.title = `${P.repo.name} · The Daily Diff`;
  }

  const persist = () => store.set(`dd-${P.id}`, { ...saved, entries, solved: [...solved], elapsed, revealed, hints, bank, hinted: [...hinted] });

  // ---------- rendering ----------
  function windowLabel() {
    const end = new Date(P.date + "T00:00:00Z");
    const from = new Date(end.getTime() - P.windowDays * 86400000).toISOString().slice(0, 10);
    const to = new Date(end.getTime() - 86400000).toISOString().slice(0, 10);
    return P.windowDays === 1 ? fmtDate(to) : `${fmtDate(from, { month: "short", day: "numeric" })} – ${fmtDate(to, { month: "short", day: "numeric" })}`;
  }

  function render() {
    const isToday = !dateParam;
    const cols = P.width;
    const cell = Math.max(28, Math.min(46, Math.floor((Math.min(window.innerWidth, 1120) - 32) / cols)));
    document.documentElement.style.setProperty("--cell", (window.innerWidth < 900 ? cell : Math.min(46, cell)) + "px");

    app.innerHTML = `
      <section class="title-row">
        <div>
          <div class="hunk"><b>@@</b> ${esc(P.repo.name)} · ${fmtDate(P.date)} · ${P.considered} commit${P.considered === 1 ? "" : "s"} from ${windowLabel()} <b>@@</b></div>
          <h1>${isToday ? (P.windowDays === 1 ? "Yesterday" : "Lately") : fmtDate(P.date, { month: "long", day: "numeric" })} in <em>${esc(P.repo.name)}</em></h1>
          <p class="pitch">Every clue is a real commit from <b>${esc(P.repo.name)}</b> with one word missing. Fill the grid and you've read the changelog. <a href="#sql">Postgres picked these words</a>, not AI.</p>
        </div>
        <div class="meta">
          <span>${P.solvers ? `${P.solvers} solved` : "be the first"}</span>
          <div class="timer" id="timer" aria-label="Timer">${fmtTime(elapsed)}</div>
        </div>
      </section>

      <div id="result"></div>

      ${!finished && !store.get("dd-intro-seen", false) ? `
      <section class="intro" id="intro">
        <div class="intro-ex">
          <div class="mono ex-label">example clue</div>
          <div class="ex-clue"><span class="mono">feat: add dark <span class="blank">____</span> toggle</span> <span class="len">(4)</span></div>
          <div class="ex-arrow">↓</div>
          <div class="ex-grid">${"MODE".split("").map((ch) => `<span>${ch}</span>`).join("")}</div>
        </div>
        <ol>
          <li><b>Every clue is a real commit</b> from ${esc(P.repo.name)} with one word missing. The missing word goes in the grid.</li>
          <li><b>${touch ? "Tap" : "Click"} a clue or a square and type.</b> Letters you place also fill in the crossing clues, so use them to crack harder ones.</li>
          <li><b>Stuck?</b> Get a letter (+10s) or open the word bank (+30s). Words turn green when they're right.</li>
        </ol>
        <button class="btn primary" id="introOk">Got it, let's play</button>
      </section>` : ""}

      <section class="board" style="--cols:${cols}">
        <div class="left">
          <div class="clue-bar" id="clueBar"></div>
          <div class="bank" id="bank" ${bank && !finished ? "" : "hidden"}></div>
          <div class="grid" id="grid" role="grid" aria-label="Crossword"></div>
          <div class="under-grid">
            <button class="btn" id="hintBtn" ${finished ? "hidden" : ""}>💡 Get a letter <span class="cost">+10s</span></button>
            <button class="btn" id="bankBtn" ${finished || bank ? "hidden" : ""}>Word bank <span class="cost">+30s</span></button>
            <button class="btn ghost" id="giveUp" ${finished ? "hidden" : ""}>Reveal all</button>
            <a class="btn" href="/year/${esc(P.repo.name)}">${esc(P.repo.name.split("/")[1])}'s 2026 →</a>
          </div>
          <div class="kbd-hint">type to fill · tab next clue · space flips direction · <a href="#" id="howLink">how to play</a></div>
        </div>
        <div class="clues">
          <div><h2>Across</h2><div id="across"></div></div>
          <div><h2>Down</h2><div id="down"></div></div>
        </div>
      </section>

      <section class="picker">
        <h3>Every team gets a puzzle</h3>
        <p>Pick a repo, or paste any public GitHub repo. Its puzzle is built from yesterday's commits.</p>
        <div class="chips">${FEATURED.map((r) => `<a class="chip" href="/r/${r}" ${r === P.repo.name.toLowerCase() ? 'aria-current="true"' : ""}>${r}</a>`).join("")}</div>
        <form class="repo-form" id="repoForm">
          <input id="repoInput" placeholder="owner/repo or a GitHub URL" aria-label="Repository" />
          <button class="btn primary">Make puzzle</button>
        </form>
      </section>

      <section class="section" id="sql" style="padding-top:0;border-top:0">
        ${sqlBlock(P.sql, `how Postgres picked these words in ${P.genMs} ms`)}
        ${P.candidates?.length ? `<div class="kbd-hint" style="padding:0 0 0 2px">Top candidates by rarity score: ${P.candidates.map((c) => `${esc(c.word)} <span style="opacity:.6">${c.score}</span>`).join(" · ")}</div>` : ""}
      </section>`;
    app.querySelector('.pitch a[href="#sql"]')?.addEventListener("click", (e) => {
      e.preventDefault();
      const d = app.querySelector("#sql details");
      if (d) { d.open = true; d.scrollIntoView({ behavior: "smooth", block: "start" }); }
    });

    renderGrid();
    renderClues();
    highlight();
    bindUI();
    if (saved.result) renderResult(saved.result, false);
    else if (revealed && saved.answers) renderReveal(saved.answers, false);
  }

  function renderGrid() {
    const g = $("#grid");
    let i = 0;
    g.innerHTML = P.grid
      .map((row, r) =>
        row
          .map((v, c) => {
            if (v < 0) return `<div class="cell block"></div>`;
            const k = r + "," + c;
            return `<div class="cell" data-k="${k}" style="--i:${i++}" role="gridcell">${v > 0 ? `<span class="num">${v}</span>` : ""}<span class="ch">${esc(entries[k] || "")}</span></div>`;
          })
          .join(""),
      )
      .join("");
    for (const w of words) if (solved.has(w.key)) markOk(w, false);
    if (revealed) g.querySelectorAll(".cell:not(.block):not(.ok)").forEach((el) => el.classList.add("revealed"));
  }

  function clueHTML(w, live = true) {
    let idx = 0;
    return esc(w.clue).replace(/\[\[(\d+)\]\]/g, (_, len) => {
      const letters = w.cells.map(([r, c]) => entries[r + "," + c] || "");
      idx++;
      const shown = live ? letters.map((l) => (l ? esc(l) : `<span class="e">_</span>`)).join("") : "_".repeat(len);
      return `<span class="blank ${solved.has(w.key) ? "ok" : revealed ? "revealed" : ""}">${shown}</span>`;
    });
  }

  function renderClues() {
    for (const dir of ["across", "down"]) {
      $("#" + dir).innerHTML = words
        .filter((w) => w.dir === dir)
        .map(
          (w) => `<div class="clue ${solved.has(w.key) ? "ok" : ""}" data-key="${w.key}">
            <span class="sign">${solved.has(w.key) ? "+" : " "}</span><span class="n">${w.n}</span>
            <span class="body"><span class="ct">${clueHTML(w)}</span> <span class="len">(${w.len})</span>
            <span class="by">${w.avatar ? `<img src="${esc(w.avatar)}" alt="" loading="lazy">` : ""}${esc(w.author || "")} · ${fmtDate(String(w.date).slice(0, 10), { month: "short", day: "numeric" })}</span></span>
          </div>`,
        )
        .join("");
    }
  }

  const wordAt = (r, c, dir) => byCell.get(r + "," + c)?.[dir];
  const curWord = () => wordAt(cur.r, cur.c, cur.dir) || wordAt(cur.r, cur.c, cur.dir === "across" ? "down" : "across");

  function highlight() {
    const w = curWord();
    if (!w) return;
    if (w.dir !== cur.dir) cur.dir = w.dir;
    document.querySelectorAll(".cell.in-word, .cell.cur").forEach((el) => el.classList.remove("in-word", "cur"));
    for (const [r, c] of w.cells) $(`[data-k="${r},${c}"]`)?.classList.add("in-word");
    $(`[data-k="${cur.r},${cur.c}"]`)?.classList.add("cur");
    document.querySelectorAll(".clue.active, .clue.cross").forEach((el) => el.classList.remove("active", "cross"));
    $(`.clue[data-key="${w.key}"]`)?.classList.add("active");
    const other = wordAt(cur.r, cur.c, w.dir === "across" ? "down" : "across");
    if (other) $(`.clue[data-key="${other.key}"]`)?.classList.add("cross");
    $("#clueBar").innerHTML = `<span class="tag">${w.n}${w.dir === "across" ? "A" : "D"}</span><span class="txt">${clueHTML(w)} <span class="len">(${w.len})</span><span class="by">${esc(w.author || "")} committed this</span></span>`;
  }

  function refreshWordText(w) {
    const el = $(`.clue[data-key="${w.key}"] .ct`);
    if (el) el.innerHTML = clueHTML(w);
  }

  function setCell(r, c, ch) {
    const k = r + "," + c;
    entries[k] = ch;
    const el = $(`[data-k="${k}"] .ch`);
    if (el) el.textContent = ch;
    const ws = byCell.get(k) || {};
    for (const w of Object.values(ws)) refreshWordText(w);
  }

  // ---------- answer checking (hash only; the answers aren't in the page) ----------
  async function sha(s) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  async function checkWords(r, c, byUser) {
    const ws = Object.values(byCell.get(r + "," + c) || {});
    for (const w of ws) {
      if (solved.has(w.key)) continue;
      const guess = w.cells.map(([rr, cc]) => entries[rr + "," + cc] || "").join("");
      if (guess.length !== w.len) continue;
      const ok = (await sha(`${P.id}:${w.key}:${guess}`)) === w.hash;
      if (ok) {
        solved.add(w.key);
        markOk(w, true);
        renderBank();
      } else if (byUser) {
        for (const [rr, cc] of w.cells) {
          const el = $(`[data-k="${rr},${cc}"]`);
          el?.classList.remove("bad");
          void el?.offsetWidth;
          el?.classList.add("bad");
          setTimeout(() => el?.classList.remove("bad"), 450);
        }
      }
    }
    persist();
    if (!finished && solved.size === words.length) finish();
  }

  function markOk(w, animate) {
    for (const [r, c] of w.cells) {
      const el = $(`[data-k="${r},${c}"]`);
      if (!el) continue;
      el.classList.add("ok");
      if (animate) { el.classList.remove("pop"); void el.offsetWidth; el.classList.add("pop"); }
    }
    const clue = $(`.clue[data-key="${w.key}"]`);
    if (clue) { clue.classList.add("ok"); clue.querySelector(".sign").textContent = "+"; refreshWordText(w); }
  }

  // ---------- input ----------
  const isLocked = (r, c) => {
    const ws = Object.values(byCell.get(r + "," + c) || {});
    return finished || ws.some((w) => solved.has(w.key));
  };

  function startTimer() {
    if (started || finished) return;
    started = true;
    lastTick = performance.now();
    ticking = setInterval(() => {
      if (document.hidden) { lastTick = performance.now(); return; }
      const now = performance.now();
      elapsed += (now - lastTick) / 1000;
      lastTick = now;
      const t = $("#timer");
      if (t) t.textContent = fmtTime(elapsed);
      if (Math.floor(elapsed) % 5 === 0) persist();
    }, 250);
  }

  function move(dr, dc) {
    let r = cur.r + dr, c = cur.c + dc;
    while (r >= 0 && c >= 0 && r < P.height && c < P.width) {
      if (byCell.has(r + "," + c)) { cur.r = r; cur.c = c; return true; }
      r += dr; c += dc;
    }
    return false;
  }

  function nextWord(delta = 1) {
    const w = curWord();
    const order = [...words.filter((x) => x.dir === "across"), ...words.filter((x) => x.dir === "down")];
    let i = order.indexOf(w);
    for (let n = 0; n < order.length; n++) {
      i = (i + delta + order.length) % order.length;
      if (!solved.has(order[i].key) || n === order.length - 1) break;
    }
    const nw = order[i];
    const empty = nw.cells.find(([r, c]) => !entries[r + "," + c]) || nw.cells[0];
    cur = { r: empty[0], c: empty[1], dir: nw.dir };
    highlight();
  }

  function type(ch) {
    if (finished) return;
    startTimer();
    const w = curWord();
    if (!w) return;
    cur.dir = w.dir;
    const at = () => w.cells.findIndex(([r, c]) => r === cur.r && c === cur.c);
    // On a locked (green) square: typing its own letter just steps over it, so typing the
    // whole word works; any other letter goes into the next open square.
    if (isLocked(cur.r, cur.c)) {
      if (entries[cur.r + "," + cur.c] === ch) {
        const nx = w.cells[at() + 1];
        if (nx) [cur.r, cur.c] = nx;
        highlight();
        return;
      }
      const open = w.cells.slice(at()).find(([r, c]) => !isLocked(r, c));
      if (!open) return;
      [cur.r, cur.c] = open;
    }
    setCell(cur.r, cur.c, ch);
    const r0 = cur.r, c0 = cur.c;
    // advance to the next square in this word (green ones included, see above)
    const nx = w.cells[at() + 1];
    if (nx) [cur.r, cur.c] = nx;
    highlight();
    checkWords(r0, c0, true).then(() => {
      const ww = wordAt(r0, c0, w.dir);
      if (ww && solved.has(ww.key) && !finished) nextWord(1);
    });
  }

  function backspace() {
    if (finished) return;
    const k = cur.r + "," + cur.c;
    if (entries[k] && !isLocked(cur.r, cur.c)) { setCell(cur.r, cur.c, ""); persist(); highlight(); return; }
    const w = curWord();
    const i = w.cells.findIndex(([r, c]) => r === cur.r && c === cur.c);
    if (i > 0) {
      const [r, c] = w.cells[i - 1];
      cur.r = r; cur.c = c;
      if (!isLocked(r, c)) setCell(r, c, "");
      persist();
    }
    highlight();
  }

  function onKey(e) {
    if (e.target.closest?.("input:not(#kbd), textarea") || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (/^[a-zA-Z]$/.test(k)) { e.preventDefault(); type(k.toUpperCase()); }
    else if (k === "Backspace") { e.preventDefault(); backspace(); }
    else if (k === "Tab" || k === "Enter") { e.preventDefault(); nextWord(e.shiftKey ? -1 : 1); }
    else if (k === " ") { e.preventDefault(); flip(); }
    else if (k.startsWith("Arrow")) {
      e.preventDefault();
      const d = { ArrowLeft: [0, -1, "across"], ArrowRight: [0, 1, "across"], ArrowUp: [-1, 0, "down"], ArrowDown: [1, 0, "down"] }[k];
      if (cur.dir !== d[2] && wordAt(cur.r, cur.c, d[2])) cur.dir = d[2];
      else move(d[0], d[1]);
      highlight();
    }
  }
  function flip() {
    const other = cur.dir === "across" ? "down" : "across";
    if (wordAt(cur.r, cur.c, other)) { cur.dir = other; highlight(); }
  }

  function bindUI() {
    $("#grid").addEventListener("pointerdown", (e) => {
      const el = e.target.closest(".cell:not(.block)");
      if (!el) return;
      const [r, c] = el.dataset.k.split(",").map(Number);
      if (r === cur.r && c === cur.c) flip();
      else { cur.r = r; cur.c = c; if (!wordAt(r, c, cur.dir)) cur.dir = cur.dir === "across" ? "down" : "across"; highlight(); }
      focusKbd();
    });
    document.querySelectorAll(".clue").forEach((el) =>
      el.addEventListener("click", () => {
        const w = words.find((x) => x.key === el.dataset.key);
        const empty = w.cells.find(([r, c]) => !entries[r + "," + c]) || w.cells[0];
        cur = { r: empty[0], c: empty[1], dir: w.dir };
        highlight();
        focusKbd();
        if (window.innerWidth < 900) $("#grid").scrollIntoView({ behavior: "smooth", block: "center" });
      }),
    );
    $("#giveUp")?.addEventListener("click", giveUp);
    $("#hintBtn")?.addEventListener("click", hintLetter);
    $("#bankBtn")?.addEventListener("click", openBank);
    $("#introOk")?.addEventListener("click", () => { store.set("dd-intro-seen", true); $("#intro")?.remove(); focusKbd(); });
    $("#howLink")?.addEventListener("click", (e) => { e.preventDefault(); store.set("dd-intro-seen", false); location.reload(); });
    renderBank();
    for (const k of hinted) $(`[data-k="${k}"]`)?.classList.add("hinted");
    $("#repoForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const v = $("#repoInput").value.trim().replace(/^https?:\/\/(www\.)?github\.com\//i, "").replace(/\/$/, "");
      const mm = v.match(/^([\w.-]+)\/([\w.-]+)/);
      if (!mm) return toast("Use the form owner/repo");
      location.href = `/r/${mm[1]}/${mm[2]}`;
    });
  }

  // phones: a hidden input summons the keyboard
  const kbd = $("#kbd");
  const touch = matchMedia("(pointer: coarse)").matches;
  function focusKbd() { if (touch && !finished) kbd.focus({ preventScroll: true }); }
  kbd.addEventListener("input", () => {
    const v = kbd.value.replace(/[^a-z]/gi, "");
    if (v) type(v.slice(-1).toUpperCase());
    kbd.value = "";
  });
  kbd.addEventListener("keydown", (e) => {
    if (e.key === "Backspace") { e.preventDefault(); backspace(); }
    else if (e.key === "Enter") { e.preventDefault(); nextWord(1); }
  });
  document.addEventListener("keydown", (e) => { if (P && e.target !== kbd) onKey(e); });
  window.addEventListener("resize", () => {
    if (!P) return;
    const cell = Math.max(28, Math.min(46, Math.floor((Math.min(window.innerWidth, 1120) - 32) / P.width)));
    document.documentElement.style.setProperty("--cell", cell + "px");
  });

  // ---------- help ----------
  function penalty(sec) {
    elapsed += sec;
    const t = $("#timer");
    if (t) { t.textContent = fmtTime(elapsed); t.classList.remove("bump"); void t.offsetWidth; t.classList.add("bump"); }
  }

  async function hintLetter() {
    if (finished) return;
    const w = curWord() || words.find((x) => !solved.has(x.key));
    if (!w) return;
    const target = solved.has(w.key) ? words.find((x) => !solved.has(x.key)) : w;
    if (!target) return;
    // first square that's empty, otherwise the first one that isn't locked
    const idx = target.cells.findIndex(([r, c]) => !entries[r + "," + c] && !isLocked(r, c));
    const i = idx >= 0 ? idx : target.cells.findIndex(([r, c]) => !isLocked(r, c) && !hinted.has(r + "," + c));
    if (i < 0) return;
    const btn = $("#hintBtn"); btn.disabled = true;
    try {
      const res = await fetch("/api/solve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ puzzleId: P.id, playerId: player(), hint: "letter", key: target.key, index: i }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      startTimer();
      const [r, c] = target.cells[i];
      setCell(r, c, data.letter);
      hinted.add(r + "," + c);
      $(`[data-k="${r},${c}"]`)?.classList.add("hinted");
      hints++;
      penalty(10);
      const nx = target.cells.find(([rr, cc]) => !entries[rr + "," + cc]);
      cur = { r: (nx || target.cells[i])[0], c: (nx || target.cells[i])[1], dir: target.dir };
      highlight();
      await checkWords(r, c, false);
    } catch { toast("Couldn't get a hint just now."); }
    btn.disabled = false;
    focusKbd();
  }

  async function openBank() {
    if (finished || bank) return;
    try {
      const res = await fetch("/api/solve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ puzzleId: P.id, playerId: player(), hint: "bank" }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      startTimer();
      bank = data.bank;
      hints += 3;
      penalty(30);
      persist();
      $("#bankBtn")?.setAttribute("hidden", "");
      renderBank();
    } catch { toast("Couldn't open the word bank just now."); }
  }

  function renderBank() {
    const el = $("#bank");
    if (!el || !bank) return;
    el.hidden = finished;
    const done = [...solved].map((k) => words.find((w) => w.key === k)).map((w) => w.cells.map(([r, c]) => entries[r + "," + c]).join("").toLowerCase());
    el.innerHTML = `<span class="mono bank-label">word bank</span>` + bank.map((b) => {
      const j = done.indexOf(b);
      if (j >= 0) done.splice(j, 1);
      return `<span class="bw ${j >= 0 ? "used" : ""}">${esc(b)} <small>${b.length}</small></span>`;
    }).join("");
  }

  // ---------- finishing ----------
  async function finish() {
    finished = true;
    clearInterval(ticking);
    $("#giveUp")?.setAttribute("hidden", "");
    $("#hintBtn")?.setAttribute("hidden", "");
    $("#bankBtn")?.setAttribute("hidden", "");
    if ($("#bank")) $("#bank").hidden = true;
    kbd.blur();
    document.querySelectorAll(".cell.cur, .cell.in-word").forEach((el) => el.classList.remove("cur", "in-word"));
    $("#grid").classList.add("done");
    const answerMap = {};
    for (const w of words) answerMap[w.key] = w.cells.map(([r, c]) => entries[r + "," + c]).join("");
    try {
      const res = await fetch("/api/solve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ puzzleId: P.id, playerId: player(), entries: answerMap, seconds: Math.max(5, Math.round(elapsed)), checks: hints, name: store.get("dd-name", "") }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "save failed");
      saved.result = { ...data, seconds: data.seconds };
      persist();
      renderResult(saved.result, true);
    } catch (err) {
      toast("Solved! (couldn't save your time: " + err.message + ")");
    }
  }

  async function giveUp() {
    if (!confirm("Reveal every answer? You won't get on today's leaderboard.")) return;
    const res = await fetch("/api/solve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ puzzleId: P.id, playerId: player(), reveal: true }) });
    const data = await res.json();
    revealed = true;
    finished = true;
    clearInterval(ticking);
    for (const a of data.answers) {
      const w = words.find((x) => x.key === a.key);
      w.cells.forEach(([r, c], i) => {
        if (!entries[r + "," + c] || !solved.has(w.key)) setCell(r, c, a.answer[i]);
      });
    }
    document.querySelectorAll(".cell:not(.block):not(.ok)").forEach((el) => el.classList.add("revealed"));
    words.forEach(refreshWordText);
    saved.answers = data.answers;
    persist();
    $("#giveUp")?.setAttribute("hidden", "");
    $("#hintBtn")?.setAttribute("hidden", "");
    $("#bankBtn")?.setAttribute("hidden", "");
    if ($("#bank")) $("#bank").hidden = true;
    renderReveal(data.answers, true);
  }

  function nextDiffIn() {
    const now = new Date();
    const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    const s = Math.max(0, Math.floor((next - now.getTime()) / 1000));
    return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
  }

  function commitsHTML(answers) {
    return `<ul class="commits">${answers
      .map((a) => {
        const w = words.find((x) => x.key === a.key);
        const msg = esc(w.clue).replace(/\[\[(\d+)\]\]/g, `<mark>${esc(a.answer.toLowerCase())}</mark>`);
        return `<li>${w.avatar ? `<img src="${esc(w.avatar)}" alt="">` : "<span></span>"}<a href="${esc(a.url)}" target="_blank" rel="noopener"><div class="msg">${msg}</div><div class="sub">${a.n}${a.dir === "across" ? "A" : "D"} · ${esc(a.author || "")} · ${a.sha.slice(0, 7)} ↗</div></a></li>`;
      })
      .join("")}</ul>`;
  }

  function shareText(r) {
    const shape = P.grid.map((row) => row.map((v) => (v < 0 ? "⬜" : "🟩")).join("")).join("\n");
    return `The Daily Diff · ${P.repo.name} · ${fmtDate(P.date, { month: "short", day: "numeric" })}\n${shape}\nmerged in ${fmtTime(r.seconds)}${hints ? ` · ${hints === 1 ? "1 hint" : "with hints"}` : " · no hints"} · faster than ${r.fasterThan}% of solvers\n${location.origin}/r/${P.repo.name}${dateParam ? "/" + dateParam : ""}`;
  }

  function renderResult(r, fresh) {
    const me = store.get("dd-name", "");
    $("#result").innerHTML = `
      <article class="result">
        <div class="result-head">
          <span class="badge">⎇ Merged</span>
          <h2>You read ${P.considered} commit${P.considered === 1 ? "" : "s"} in ${fmtTime(r.seconds)}${hints ? "" : ", no hints"}.</h2>
          <span class="mono" style="margin-left:auto;color:var(--ink-3);font-size:13px">${dateParam ? "" : `next diff in ${nextDiffIn()}`}</span>
        </div>
        <div class="stats">
          <div class="stat"><b>${fmtTime(r.seconds)}</b><span>your time</span></div>
          <div class="stat"><b>#${r.rank}</b><span>of ${r.total} solver${r.total === 1 ? "" : "s"}</span></div>
          <div class="stat"><b>${r.fasterThan}%</b><span>of solvers were slower</span></div>
          <div class="stat"><b>${r.streak}</b><span>day streak</span></div>
        </div>
        <div class="result-body">
          <div>
            <h4>Today's board</h4>
            <ol class="board-list">${r.leaderboard
              .map((l, i) => `<li class="${l.me ? "me" : ""} ${l.is_demo ? "demo" : ""}"><span class="rk">${i + 1}</span><span>${esc(l.me ? (me || "you") : l.name)}</span><span>${fmtTime(l.seconds)}</span></li>`)
              .join("")}</ol>
            <form class="name-form" id="nameForm"><input id="nameInput" maxlength="24" placeholder="Put your name on the board" value="${esc(me)}" /><button class="btn">Save</button></form>
            <div class="share-row">
              <button class="btn primary" id="shareBtn">Copy result</button>
              <a class="btn" href="/year/${esc(P.repo.name)}">See the year →</a>
            </div>
          </div>
          <div>
            <h4>You just read the changelog</h4>
            ${commitsHTML(r.answers)}
          </div>
        </div>
        ${sqlBlock(r.sql, `your rank and streak came from ${r.sql?.length || 0} window-function queries`)}
      </article>`;
    $("#shareBtn").onclick = async () => {
      const text = shareText(r);
      try {
        if (navigator.share && touch) await navigator.share({ text });
        else { await navigator.clipboard.writeText(text); toast("Copied. Paste it in your team chat."); }
      } catch {}
    };
    $("#nameForm").onsubmit = async (e) => {
      e.preventDefault();
      const name = $("#nameInput").value.trim().slice(0, 24);
      store.set("dd-name", name);
      const answerMap = {};
      for (const w of words) answerMap[w.key] = w.cells.map(([rr, cc]) => entries[rr + "," + cc]).join("");
      const res = await fetch("/api/solve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ puzzleId: P.id, playerId: player(), entries: answerMap, seconds: r.seconds, name }) });
      if (res.ok) {
        saved.result = await res.json();
        persist();
        renderResult(saved.result, false);
        toast("You're on the board.");
      }
    };
    if (fresh) $("#result").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function renderReveal(answers, fresh) {
    $("#result").innerHTML = `
      <article class="result">
        <div class="result-head"><span class="badge gave-up">Closed without merging</span><h2>Here's what shipped.</h2></div>
        <div class="result-body"><div><h4>Try another repo</h4><div class="chips">${FEATURED.map((r) => `<a class="chip" href="/r/${r}">${r}</a>`).join("")}</div></div>
        <div><h4>The commits behind the puzzle</h4>${commitsHTML(answers)}</div></div>
      </article>`;
    if (fresh) $("#result").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function renderError(msg) {
    app.innerHTML = `<div class="error"><h2>Merge conflict</h2><p>${esc(msg)}</p>
      <div class="chips" style="justify-content:center;margin-top:18px">${FEATURED.map((r) => `<a class="chip" href="/r/${r}">${r}</a>`).join("")}</div></div>`;
  }

  load();
})();
