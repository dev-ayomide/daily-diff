// Lays words out as a small criss-cross puzzle. Deterministic for a given
// seed, so a repo's puzzle for a given day is the same for everyone.

export function rng(seedStr) {
  let h = 1779033703 ^ seedStr.length;
  for (let i = 0; i < seedStr.length; i++) {
    h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

const MAX = 13; // final grid can't exceed MAX x MAX
const BOARD = 40;

function attempt(words, rand, maxWords) {
  const grid = new Map(); // "r,c" -> letter
  const dirs = new Map(); // "r,c" -> directions already running through the cell
  const placed = [];
  const at = (r, c) => grid.get(r + "," + c);

  const bbox = () => {
    let r0 = Infinity, r1 = -Infinity, c0 = Infinity, c1 = -Infinity;
    for (const k of grid.keys()) {
      const [r, c] = k.split(",").map(Number);
      r0 = Math.min(r0, r); r1 = Math.max(r1, r); c0 = Math.min(c0, c); c1 = Math.max(c1, c);
    }
    return { r0, r1, c0, c1 };
  };

  function fits(word, r, c, dir) {
    const dr = dir === "down" ? 1 : 0, dc = dir === "across" ? 1 : 0;
    if (at(r - dr, c - dc) || at(r + dr * word.length, c + dc * word.length)) return -1;
    let cross = 0;
    for (let i = 0; i < word.length; i++) {
      const rr = r + dr * i, cc = c + dc * i;
      const cur = at(rr, cc);
      if (cur) {
        if (cur !== word[i] || dirs.get(rr + "," + cc)?.has(dir)) return -1;
        cross++;
      } else {
        // no side-by-side letters, or we'd create junk words
        if (at(rr + dc, cc + dr) || at(rr - dc, cc - dr)) return -1;
      }
    }
    return cross;
  }

  function put(w, r, c, dir) {
    const dr = dir === "down" ? 1 : 0, dc = dir === "across" ? 1 : 0;
    for (let i = 0; i < w.answer.length; i++) {
      const k = r + dr * i + "," + (c + dc * i);
      grid.set(k, w.answer[i]);
      if (!dirs.has(k)) dirs.set(k, new Set());
      dirs.get(k).add(dir);
    }
    placed.push({ ...w, row: r, col: c, dir });
  }

  const [first, ...rest] = words;
  put(first, BOARD / 2, BOARD / 2 - Math.floor(first.answer.length / 2), rand() < 0.5 ? "across" : "down");

  let pool = rest.slice();
  let progress = true;
  while (progress && placed.length < maxWords) {
    progress = false;
    for (const w of pool) {
      if (placed.length >= maxWords) break;
      const options = [];
      for (const p of placed) {
        const dir = p.dir === "across" ? "down" : "across";
        for (let i = 0; i < p.answer.length; i++) {
          for (let j = 0; j < w.answer.length; j++) {
            if (p.answer[i] !== w.answer[j]) continue;
            const pr = p.dir === "across" ? p.row : p.row + i;
            const pc = p.dir === "across" ? p.col + i : p.col;
            const r = dir === "down" ? pr - j : pr;
            const c = dir === "across" ? pc - j : pc;
            const cross = fits(w.answer, r, c, dir);
            if (cross < 1) continue;
            // keep the bounding box within MAX
            const b = bbox();
            const er = dir === "down" ? r + w.answer.length - 1 : r;
            const ec = dir === "across" ? c + w.answer.length - 1 : c;
            const h = Math.max(b.r1, er) - Math.min(b.r0, r) + 1;
            const wd = Math.max(b.c1, ec) - Math.min(b.c0, c) + 1;
            if (h > MAX || wd > MAX) continue;
            options.push({ r, c, dir, score: cross * 10 - (h * wd) / 8 + rand() * 3 });
          }
        }
      }
      if (options.length) {
        options.sort((a, b) => b.score - a.score);
        const o = options[0];
        put(w, o.r, o.c, o.dir);
        pool = pool.filter((x) => x !== w);
        progress = true;
      }
    }
  }
  return { placed, bbox: bbox(), grid };
}

// words: [{ answer, ...meta }] best first. Returns a cropped, numbered puzzle.
export function buildCrossword(words, seed, { maxWords = 9 } = {}) {
  const rand = rng(seed);
  const clean = words.map((w) => ({ ...w, answer: w.answer.toUpperCase() }));
  let best = null;
  for (let t = 0; t < 120; t++) {
    // Shuffle lightly: keep strong words near the front, longer words first.
    const order = clean
      .map((w, i) => ({ w, k: i * 0.6 + rand() * 6 - w.answer.length * 0.5 }))
      .sort((a, b) => a.k - b.k)
      .map((x) => x.w)
      .slice(0, 18);
    const res = attempt(order, rand, maxWords);
    const area = (res.bbox.r1 - res.bbox.r0 + 1) * (res.bbox.c1 - res.bbox.c0 + 1);
    const letters = res.grid.size;
    const h = res.bbox.r1 - res.bbox.r0 + 1, wd = res.bbox.c1 - res.bbox.c0 + 1;
    const score = res.placed.length * 100 + (letters / area) * 80 - area * 0.3 - Math.abs(h - wd) * 6;
    if (!best || score > best.score) best = { ...res, score };
  }

  const { placed, bbox } = best;
  const height = bbox.r1 - bbox.r0 + 1;
  const width = bbox.c1 - bbox.c0 + 1;
  const words2 = placed.map((p) => ({ ...p, row: p.row - bbox.r0, col: p.col - bbox.c0 }));

  // Standard numbering: scan rows then columns, a number per starting cell.
  const starts = new Map();
  for (const w of words2) starts.set(w.row * 100 + w.col, true);
  const numbers = new Map();
  let n = 0;
  for (let r = 0; r < height; r++)
    for (let c = 0; c < width; c++) if (starts.has(r * 100 + c)) numbers.set(r * 100 + c, ++n);

  const cells = Array.from({ length: height }, () => Array(width).fill(0));
  for (const w of words2) {
    w.n = numbers.get(w.row * 100 + w.col);
    for (let i = 0; i < w.answer.length; i++) {
      const r = w.dir === "down" ? w.row + i : w.row;
      const c = w.dir === "across" ? w.col + i : w.col;
      cells[r][c] = 1;
    }
  }
  const numberGrid = cells.map((row, r) => row.map((v, c) => (v ? numbers.get(r * 100 + c) || 0 : -1)));
  const sorter = (a, b) => a.n - b.n;
  return {
    width,
    height,
    grid: numberGrid, // -1 = block, 0 = letter cell, n = numbered letter cell
    across: words2.filter((w) => w.dir === "across").sort(sorter),
    down: words2.filter((w) => w.dir === "down").sort(sorter),
  };
}
