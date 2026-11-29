// Faster drop-in replacement for makefun-diff 1.0.0: run(input) returns the
// exact same patch string for every input, computed with an integer-token
// Myers search (furthest-reaching V rows kept per edit count, then a
// backtrack that replays the reference's own tie-break: the candidate that
// reaches further into the old text wins, and a deletion wins a tie).
//
// Lines: a text is cut after every "\n"; the last line may lack it. Lines are
// compared by (text, has-newline) identity via integer ids.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';
const SENT = -1000000000;

/** Split a text into line parts and per-line integer ids. */
function tokenize(text, idMap) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const count = last + (parts[last] !== '' ? 1 : 0);
  const ids = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    let id = idMap.get(parts[i]);
    if (id === undefined) {
      id = idMap.size;
      idMap.set(parts[i], id);
    }
    // One id space for lines ending in "\n", another for a final line without.
    ids[i] = i < last ? id * 2 : id * 2 + 1;
  }
  return { parts, ids, count };
}

/**
 * The edit runs of A[a0..a1) into B[b0..b1) under the reference's greedy
 * Myers search, as merged [{kind, count}] in order. Positions follow the
 * reference: oldPos/newPos are the last consumed index (-1 for none).
 */
function editRuns(A, B, a0, a1, b0, b1) {
  const oldLen = a1 - a0;
  const newLen = b1 - b0;
  const rows = []; // rows[d] = Int32Array of V (oldPos) indexed by k + d
  // d = 0: the initial path snakes along diagonal 0.
  {
    let x = -1;
    let y = -1;
    while (x + 1 < oldLen && y + 1 < newLen && A[a0 + x + 1] === B[b0 + y + 1]) { x++; y++; }
    const row = new Int32Array(1);
    row[0] = x;
    rows.push(row);
    if (x + 1 >= oldLen && y + 1 >= newLen) return x >= 0 ? [{ kind: KEEP, count: x + 1 }] : [];
  }
  let foundD = -1;
  let foundK = 0;
  const maxEdit = oldLen + newLen;
  for (let d = 1; d <= maxEdit && foundD < 0; d++) {
    const prev = rows[d - 1];
    const prevLen = prev.length;
    const row = new Int32Array(2 * d + 1);
    row.fill(SENT);
    for (let k = -d; k <= d; k += 2) {
      const remIdx = k + d - 2;
      const addIdx = k + d;
      const rem = remIdx >= 0 && remIdx < prevLen ? prev[remIdx] : SENT;
      const add = addIdx >= 0 && addIdx < prevLen ? prev[addIdx] : SENT;
      const canRemove = rem !== SENT && rem + 1 < oldLen;
      const canAdd = add !== SENT && add - k < newLen;
      if (!canRemove && !canAdd) continue;
      const byDeletion = canRemove ? rem + 1 : -2;
      const byInsertion = canAdd ? add : -2;
      let x = byDeletion >= byInsertion ? byDeletion : byInsertion;
      let ai = a0 + x + 1;
      let bi = b0 + x - k + 1;
      while (ai < a1 && bi < b1 && A[ai] === B[bi]) { ai++; bi++; }
      x = ai - a0 - 1;
      row[k + d] = x;
      if (x + 1 >= oldLen && bi - b0 >= newLen) { foundD = d; foundK = k; break; }
    }
    rows.push(row);
  }
  if (foundD < 0) throw new Error('makefun-diff: the search ended without reaching both ends');
  // Backtrack from (foundD, foundK), replaying the forward tie-break.
  const segs = []; // backward segments: alternating snake / move kinds
  let k = foundK;
  let x = rows[foundD][k + foundD];
  for (let d = foundD; d >= 1; d--) {
    const prev = rows[d - 1];
    const remIdx = k - 1 + (d - 1);
    const addIdx = k + 1 + (d - 1);
    const rem = remIdx >= 0 && remIdx < prev.length ? prev[remIdx] : SENT;
    const add = addIdx >= 0 && addIdx < prev.length ? prev[addIdx] : SENT;
    const canRemove = rem !== SENT && rem + 1 < oldLen;
    const canAdd = add !== SENT && add - k < newLen;
    const byDeletion = canRemove ? rem + 1 : -2;
    const byInsertion = canAdd ? add : -2;
    let preX;
    let move;
    if (byDeletion >= byInsertion) { preX = byDeletion; move = DELETE; k = k - 1; }
    else { preX = byInsertion; move = INSERT; k = k + 1; }
    const snake = x - preX;
    if (snake > 0) segs.push({ kind: KEEP, count: snake });
    segs.push({ kind: move, count: 1 });
    x = prev[k + (d - 1)];
  }
  if (x + 1 > 0) segs.push({ kind: KEEP, count: x + 1 });
  segs.reverse();
  // Merge adjacent runs of one kind.
  const runs = [];
  for (const s of segs) {
    const lastRun = runs[runs.length - 1];
    if (lastRun && lastRun.kind === s.kind) lastRun.count += s.count;
    else runs.push({ kind: s.kind, count: s.count });
  }
  return runs;
}

/** A line as the patch writes it: op, the line, and "%" alone when it had no newline. */
function written(op, part, hasNewline) {
  return hasNewline ? `${op}${part}\n` : `${op}${part}\n%\n`;
}

/** makefun-diff 1.0.0's patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const idMap = new Map();
  const ta = tokenize(input.old, idMap);
  const tb = tokenize(input.new, idMap);
  const a = ta.ids;
  const b = tb.ids;
  const n = ta.count;
  const m = tb.count;
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  if (prefix + suffix < n || prefix + suffix < m) {
    for (const r of editRuns(a, b, prefix, n - suffix, prefix, m - suffix)) runs.push(r);
  }
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) { o += r.count; p += r.count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) { c.dels += r.count; o += r.count; deleted += r.count; }
    else { c.ins += r.count; p += r.count; inserted += r.count; }
  }

  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const aParts = ta.parts;
  const bParts = tb.parts;
  const aLast = aParts.length - 1;
  const bLast = bParts.length - 1;
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, aParts[at], at < aLast));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, aParts[c.o + i], c.o + i < aLast));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, bParts[c.p + i], c.p + i < bLast));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, aParts[at], at < aLast));
  }
  return out.join('');
}
