(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.PrEngine = make();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const DEFAULTS = {
  perMonth: 100, rate: 700, people: {}, hoursPerPerson: 120, taskMin: 15, decisionMin: 5,
  handoffH: 4, loopShare: 0.2, endShare: 0.1, autoFactor: 0.1, dayH: 8,
};
const SYS = 'sys';
const SYS_NAME = 'Система';
const OVER_DAYS = 20;

function assume(a) {
  a = a || {};
  const r = {};
  Object.keys(DEFAULTS).forEach((k) => {
    const v = a[k] == null || a[k] === '' ? NaN : +a[k];
    r[k] = isFinite(v) && v >= 0 && (v > 0 || (k !== 'dayH' && k !== 'hoursPerPerson')) ? v : DEFAULTS[k];
  });
  for (const key of ['people', 'minutes', 'wait_hours']) r[key] = { ...a[key] };
  return r;
}

const FIELD = { volume: 'perMonth', rate: 'rate' };
function applyAnswers(a, understood) {
  const A = assume(a);
  (understood || []).forEach((u) => {
    const v = u && u.value != null && u.value !== '' ? +u.value : NaN;
    const f = String(u && u.field);
    const m = /^(s\d+)\.(minutes|wait_hours)$|^(r\d+)\.people$/.exec(f);
    if (!(isFinite(v) && v >= 0)) return;
    if (m) (m[1] ? A[m[2]] : A.people)[m[1] || m[3]] = v;
    else if (FIELD[f]) A[FIELD[f]] = v;
  });
  return A;
}

function withAnswers(proc, a) {
  const A = assume(a);
  const steps = proc.steps.map((s) => {
    const m = A.minutes[s.id];
    const w = A.wait_hours[s.id];
    if (m == null && w == null) return s;
    const copy = { ...s };
    if (m != null) copy.minutes = +m;
    if (w != null) copy.wait_hours = +w;
    return copy;
  });
  return { ...proc, steps };
}
const peopleOf = (A, role) => +A.people[role] > 0 ? +A.people[role] : 1;
const index = (proc) => Object.fromEntries(proc.steps.map((s) => [s.id, s]));
const startOf = (proc) => proc.steps.find((s) => s.kind === 'start') || proc.steps[0];
const isWork = (s) => s.kind === 'task' || s.kind === 'decision';
const roleOf = (s) => (s.auto ? SYS : s.role);
const externals = (proc) => new Set((proc.roles || []).filter((r) => r.external === true).map((r) => r.id));

function outs(s) {
  if (s.kind === 'decision') return (s.branches || []).map((b) => ({ to: b.to, label: b.label || '', mid: b.mid }));
  return (s.next || []).map((to) => ({ to, label: '' }));
}

// mid сохраняет долю ветки после удаления шага перед концом.
function edges(proc, A) {
  A = assume(A);
  const { by, back } = graph(proc);
  const fin = (id, seen) => {
    const os = outs(by[id]).filter((o) => by[o.to]);
    seen.add(id);
    return !os.length || os.some((o) => !back.has(id + '>' + o.to) && !seen.has(o.to) && fin(o.to, seen));
  };
  const out = [];
  proc.steps.forEach((s) => {
    const os = outs(s).filter((o) => by[o.to]);
    if (!os.length || s.kind === 'end') return;
    let k = os.map((o) => (s.kind !== 'decision' ? 0 : back.has(s.id + '>' + o.to) || !fin(o.to, new Set()) ? 1 : by[o.to].kind === 'end' && !o.mid ? 2 : 0));
    if (!k.includes(0)) k = k.map((x) => x & 1);
    const n = k.filter((x) => !x).length;
    const sh = (x) => (x === 1 ? A.loopShare : A.endShare);
    const fix = k.reduce((t, x) => t + (x && sh(x)), 0);
    if (!n) throw new RangeError('Нет выхода из петли.');
    if (fix >= 1) throw new RangeError('Сумма заданных долей на развилке должна быть меньше 1.');
    os.forEach((o, i) => {
      const p = k[i] ? sh(k[i]) : (1 - fix) / n;
      out.push({ from: s.id, to: o.to, label: o.label, p, loop: k[i] === 1 });
    });
  });
  return out;
}

// (I − Pᵀ)v = старт. Для поглощающей цепи диагональные опоры положительны.
function visits(proc, A, E) {
  const ids = proc.steps.map((s) => s.id);
  const start = startOf(proc).id;
  const n = ids.length;
  const rows = ids.map((id) => [...ids.map((x) => +(x === id)), +(id === start)]);
  for (const e of E || edges(proc, A)) rows[ids.indexOf(e.to)][ids.indexOf(e.from)] -= e.p;
  rows.forEach((pivot, i) => {
    const d = pivot[i];
    if (!(d > 1e-12)) throw new RangeError('Проверьте выход из петли.');
    for (let k = i; k <= n; k++) pivot[k] /= d;
    for (const row of rows) {
      const f = row[i];
      if (row !== pivot && f) for (let k = i; k <= n; k++) row[k] -= f * pivot[k];
    }
  });
  return Object.fromEntries(ids.map((id, i) => [id, rows[i][n]]));
}

function rawMinutes(s, A) {
  if (!isWork(s)) return 0;
  if (s.minutes != null && isFinite(+s.minutes)) return +s.minutes;
  return s.kind === 'decision' ? A.decisionMin : A.taskMin;
}
const minutesOf = (s, A) => rawMinutes(s, A) * (s.auto ? A.autoFactor : 1);

function edgeWait(from, to, A) {
  if (!isWork(to)) return 0;
  if (to.wait_hours != null && isFinite(+to.wait_hours)) return +to.wait_hours;
  const a = roleOf(from);
  const b = roleOf(to);
  return a !== b && a !== SYS && b !== SYS ? A.handoffH : 0;
}

function calc(proc, assumptions) {
  const A = assume(assumptions);
  const by = index(proc);
  const E = edges(proc, A);
  const v = visits(proc, A, E);
  const ext = externals(proc);
  const roles = {};
  proc.steps.forEach((s) => {
    const r = roleOf(s);
    if (!isWork(s) || r === SYS || ext.has(r)) return;
    const R = roles[r] || (roles[r] = { vmin: 0, vis: 0 });
    R.vmin += v[s.id] * minutesOf(s, A);
    R.vis += v[s.id];
  });
  let hours = 0;
  let bottleneck = null;
  let over = false;
  Object.keys(roles).forEach((r) => {
    const R = roles[r];
    R.people = peopleOf(A, r);
    R.hours = (A.perMonth * R.vmin) / 60;
    const rho = R.hours / (R.people * A.hoursPerPerson);
    R.rho = Math.abs(rho - 1) <= 1e-12 ? 1 : rho;
    R.mean = R.vis ? R.vmin / R.vis / 60 : 0;
    R.wq = R.rho >= 1 ? Infinity : R.rho / (1 - R.rho) * R.mean;
    R.level = R.rho >= 1 ? 'over' : R.rho > 0.85 ? 'hot' : 'ok';
    hours += R.hours;
    if (R.rho >= 1) over = true;
    if (!bottleneck || R.rho > roles[bottleneck].rho) bottleneck = r;
  });
  const waitIn = {};
  const fromText = {};
  E.forEach((e) => {
    const t = by[e.to];
    fromText[e.to] = t.wait_hours != null && isWork(t);
    waitIn[e.to] = (waitIn[e.to] || 0) + v[e.from] * e.p * edgeWait(by[e.from], t, A);
  });
  const steps = {};
  let total = 0;
  proc.steps.forEach((s) => {
    const r = roleOf(s);
    const R = isWork(s) ? roles[r] : null;
    const m = minutesOf(s, A);
    const wait = v[s.id] > 1e-9 ? (waitIn[s.id] || 0) / v[s.id] : 0;
    const wq = R ? R.wq : 0;
    const lam = (A.perMonth * v[s.id]) / A.hoursPerPerson;
    steps[s.id] = {
      v: v[s.id], minutes: m, wait, waitSrc: fromText[s.id] ? 'text' : wait > 0 ? 'handoff' : null,
      role: r, ext: ext.has(r), level: R ? R.level : 'ok',
      queueN: R ? (isFinite(wq) ? lam * wq : Infinity) : 0, queueDays: wq / A.dayH,
    };
    if (isFinite(wq)) total += v[s.id] * (m / 60 + wait + wq);
  });
  return {
    A, edges: E, visits: v, roles, steps, bottleneck, over,
    hours, rub: hours * A.rate, days: over ? Infinity : total / A.dayH,
  };
}

function actions(proc, improve, overrides) {
  const by = index(proc);
  const ext = externals(proc);
  const out = {};
  (improve?.changes || []).forEach((c) => {
    if (by[c.step]) out[c.step] = { action: c.action, merge_into: c.merge_into || null, how: c.how || '', risk: c.risk || '' };
  });
  Object.keys(overrides || {}).forEach((id) => {
    if (by[id]) out[id] = Object.assign({ merge_into: null, how: '', risk: '' }, out[id], { action: overrides[id] });
  });
  Object.keys(out).forEach((id) => {
    const s = by[id];
    const a = out[id];
    const ok = ext.has(s.role) ? ['keep'] : s.kind === 'task' ? ['keep', 'automate', 'remove', 'merge'] : s.kind === 'decision' ? ['keep', 'automate'] : ['keep'];
    if (!ok.includes(a.action) || (a.action === 'merge' && (!by[a.merge_into] || a.merge_into === id))) a.action = 'keep';
  });
  return out;
}

function after(proc, improve, overrides, assumptions) {
  const A = assume(assumptions);
  const acts = actions(proc, improve, overrides);
  const steps = proc.steps.map((s) => {
    const copy = { ...s };
    if (s.next) copy.next = s.next.slice();
    if (s.branches) copy.branches = s.branches.map((b) => ({ ...b }));
    return copy;
  });
  const by = index({ steps });
  const gone = {};
  steps.forEach((s) => {
    const a = acts[s.id]?.action;
    if (a === 'automate') s.auto = true;
    else if (a === 'remove' || a === 'merge') gone[s.id] = a;
  });
  const final = (id) => { const seen = {}; while (gone[id] === 'merge' && !seen[id]) { seen[id] = 1; id = acts[id].merge_into; } return id; };
  steps.forEach((s) => {
    if (gone[s.id] !== 'merge') return;
    const t = by[final(s.id)];
    if (!t || gone[t.id]) return;
    t.minutes = rawMinutes(t, A) + rawMinutes(proc.steps.find((x) => x.id === s.id), A);
    (t.merged || (t.merged = [])).push(s.id);
  });
  const resolve = (id) => {
    const seen = {};
    while (id && gone[id]) {
      if (seen[id]) return null;
      seen[id] = 1;
      id = (by[id].next || [])[0];
    }
    return id && by[id] ? id : null;
  };
  const kept = steps.filter((s) => !gone[s.id]);
  kept.forEach((s) => {
    if (s.next) s.next = s.next.map(resolve).filter((t, i, a) => t && t !== s.id && a.indexOf(t) === i);
    if (s.branches) s.branches = s.branches.map((b) => Object.assign(b, { to: resolve(b.to), mid: b.mid || (by[b.to] || b).kind !== 'end' })).filter((b) => b.to);
  });
  const roles = proc.roles.slice();
  if (kept.some((s) => s.auto)) roles.push({ id: SYS, name: SYS_NAME });
  return { ...proc, steps: kept, roles, removed: Object.keys(gone), actions: acts };
}

function report(proc, improve, overrides, assumptions, answered) {
  const A = assume(assumptions);
  const p = withAnswers(proc, A);
  const ans = new Set(answered || []);
  const b = calc(p, A);
  const a = calc(after(p, improve, overrides, A), A);
  const acts = actions(p, improve, overrides);
  const src = (f) => (ans.has(f) ? 'answer' : 'assume');
  const S = { volume: src('volume'), rate: src('rate'), people: {}, minutes: {}, wait: {} };
  Object.keys(b.roles).forEach((r) => { S.people[r] = src(r + '.people'); });
  p.steps.forEach((s) => {
    const x = b.steps[s.id];
    if (isWork(s)) S.minutes[s.id] = s.minutes != null ? 'answer' : 'assume';
    if (x.wait > 0) S.wait[s.id] = x.waitSrc === 'text' ? 'answer' : 'assume';
  });
  const stepHours = (x) => b.roles[x.role] ? x.v * x.minutes * A.perMonth / 60 : 0;
  const worst = p.steps.filter((s) => b.roles[b.steps[s.id].role] && isWork(s)).map((s) => {
    const x = b.steps[s.id];
    const R = b.roles[x.role];
    const hours = stepHours(x);
    return { id: s.id, name: s.name, role: x.role, hours, rub: hours * A.rate, minutes: x.minutes, v: x.v, rho: R.rho, level: R.level };
  }).filter((w) => w.hours > 0).sort((u, v) => v.hours - u.hours).slice(0, 2);
  const options = [];
  let first = null;
  Object.keys(acts).forEach((id) => {
    if (acts[id].action !== 'automate') return;
    const r = calc(after(p, null, { [id]: 'automate' }, A), A);
    const hours = stepHours(b.steps[id]);
    const e = { id, name: p.steps.find((s) => s.id === id).name, how: acts[id].how, hours, rub: hours * A.rate, days: r.days };
    options.push(e);
    if (!first || e.rub > first.rub + 1e-9) first = e;
  });
  return { A, before: b, after: a, worst, first, options, src: S };
}


// ₽ × процент даёт копейки. Учитываем ошибку арифметики у полкопейки.
function payback(hours, rate, share, setup, monthly) {
  if (share > 100 || ![hours, rate, share, setup, monthly].every((v) => v >= 0 && Number.isFinite(v))) return;
  const gross = hours * rate * share;
  const eps = Math.min(.0001, 16 * Number.EPSILON * Math.max(1, gross));
  const net = Math.round(gross + eps) - Math.round(monthly * 100);
  const cost = Math.round(setup * 100);
  const year = 12 * net - cost;
  if (Number.isSafeInteger(year)) return {
    net: net / 100, year: year / 100, months: net > 0 ? Math.ceil(cost / net) : null,
  };
}

const G = { pad: 8, gap: 36, taskH: 44, evR: 12, dHalf: 17, cw: 6.1, cwSmall: 5.6, lh: 12, lane: 9 };

function wrap(text, max, lines) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const out = [];
  let cur = '';
  max = Math.max(4, max);
  words.forEach((w) => {
    while (w.length > max) { if (cur) { out.push(cur); cur = ''; } out.push(w.slice(0, max - 1) + '-'); w = w.slice(max - 1); }
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= max) cur += ' ' + w;
    else { out.push(cur); cur = w; }
  });
  if (cur) out.push(cur);
  if (out.length > lines) {
    const last = out.slice(lines - 1).join(' ');
    out.length = lines - 1;
    out.push(last.length > max ? last.slice(0, max - 1).replace(/[\s,.;:-]+$/, '') + '…' : last);
  }
  return out;
}

function graph(proc) {
  const by = index(proc);
  const state = {};
  const back = new Set();
  const order = [];
  const go = (id) => {
    state[id] = 1;
    order.push(id);
    outs(by[id]).forEach((o) => {
      if (!by[o.to]) return;
      if (state[o.to] === 1) back.add(id + '>' + o.to);
      else if (!state[o.to]) go(o.to);
    });
    state[id] = 2;
  };
  go(startOf(proc).id);
  proc.steps.forEach((s) => { if (!state[s.id]) go(s.id); });
  const E = [];
  proc.steps.forEach((s) => outs(s).forEach((o) => {
    if (by[o.to]) E.push({ id: 'f' + (E.length + 1), from: s.id, to: o.to, label: o.label, back: back.has(s.id + '>' + o.to) });
  }));
  return { by, order, back, E, rank: ranks(proc, E) };
}

function ranks(proc, E) {
  const indeg = {};
  const rank = {};
  proc.steps.forEach((s) => { indeg[s.id] = 0; rank[s.id] = 0; });
  E.forEach((e) => { if (!e.back) indeg[e.to]++; });
  const q = proc.steps.filter((s) => !indeg[s.id]).map((s) => s.id);
  while (q.length) {
    const id = q.shift();
    E.forEach((e) => {
      if (e.back || e.from !== id) return;
      rank[e.to] = Math.max(rank[e.to], rank[id] + 1);
      if (--indeg[e.to] === 0) q.push(e.to);
    });
  }
  return rank;
}

function layout(proc, opts) {
  const W = opts?.width || 360;
  const { by, order, E, rank } = graph(proc);
  const nBack = E.filter((e) => e.back).length;
  let leftN = 0;
  let res = null;
  for (let pass = 0; pass < 3; pass++) {
    res = place(leftN);
    if (res.leftUsed <= leftN) break;
    leftN = res.leftUsed;
  }
  return res;

  function place(leftLanes) {
    const xL = G.pad + leftLanes * G.lane;
    const xR = W - G.pad - (nBack ? 8 + nBack * G.lane : 0);
    const CW = xR - xL;
    const nodes = {};
    const rows = [];
    const maxRank = Math.max(...Object.values(rank));
    let y = G.pad + (nBack ? 8 : 0);
    for (let r = 0; r <= maxRank; r++) {
      const ids = order.filter((id) => rank[id] === r);
      let row = [];
      let wt = 0;
      const flush = () => { if (row.length) rows.push(row); row = []; wt = 0; };
      ids.forEach((id) => {
        const w = by[id].kind === 'decision' ? 2 : 1;
        if (wt + w > 3) flush();
        row.push(id);
        wt += w;
      });
      flush();
    }
    rows.forEach((row, ri) => {
      const wts = row.map((id) => (by[id].kind === 'decision' ? 2 : 1));
      const sum = wts.reduce((a, b) => a + b, 0);
      let cx0 = xL;
      let rowH = 0;
      const made = row.map((id, i) => {
        const s = by[id];
        const cellL = cx0;
        const cellR = cx0 + (CW * wts[i]) / sum;
        cx0 = cellR;
        const n = { id, kind: s.kind, row: ri, col: i, rowN: row.length, cellL, cellR };
        if (s.kind === 'task') {
          n.cx = (cellL + cellR) / 2;
          n.sw = Math.min(cellR - cellL - (row.length > 2 ? 6 : 10), 210);
          n.lines = wrap(s.name, Math.floor((n.sw - 16) / G.cw), 9);
          n.sh = Math.max(G.taskH, n.lines.length * G.lh + 12);
        } else {
          const half = s.kind === 'decision' ? G.dHalf : G.evR;
          n.cx = row.length === 1 ? (xL + xR) / 2 : cellL + Math.min((cellR - cellL) / 2, half + 34);
          n.sw = n.sh = half * 2;
          n.lx = n.cx + half + 6;
          n.lines = wrap(s.name, Math.floor((cellR - 4 - n.lx) / G.cwSmall), 9);
        }
        n.sx = n.cx - n.sw / 2;
        rowH = Math.max(rowH, n.sh, n.lines.length * G.lh * (s.kind === 'task' ? 0 : 1));
        return n;
      });
      made.forEach((n) => {
        n.cy = y + rowH / 2;
        n.sy = n.cy - n.sh / 2;
        n.top = n.sy;
        n.bottom = n.sy + n.sh;
        n.rowTop = y;
        n.rowBottom = y + rowH;
        const lw = n.lx ? Math.max(...n.lines.map((l) => l.length)) * G.cwSmall : 0;
        n.box = { x: n.sx, y: Math.min(n.sy, n.cy - (n.lines.length * G.lh) / 2), w: n.lx ? n.lx + lw - n.sx : n.sw, h: 0 };
        n.box.h = Math.max(n.sy + n.sh, n.cy + (n.lx ? (n.lines.length * G.lh) / 2 : 0)) - n.box.y;
        n.ly = n.cy - ((n.lines.length - 1) * G.lh) / 2;
        nodes[n.id] = n;
      });
      y += rowH + G.gap;
    });
    const all = Object.values(nodes);
    const hits = (x1, y1, x2, y2, skip) => all.some((n) => {
      if (skip.indexOf(n.id) >= 0) return false;
      const b = n.box;
      return Math.max(x1, x2) > b.x - 3 && Math.min(x1, x2) < b.x + b.w + 3 && Math.max(y1, y2) > b.y - 3 && Math.min(y1, y2) < b.y + b.h + 3;
    });
    let leftUsed = 0;
    const out = [];
    const backs = E.filter((e) => e.back).sort((a, b) => (nodes[a.from].cy - nodes[a.to].cy) - (nodes[b.from].cy - nodes[b.to].cy));
    E.filter((e) => !e.back).forEach((e) => {
      const u = nodes[e.from];
      const v = nodes[e.to];
      const off = (u.col - (u.rowN - 1) / 2) * 5;
      const myV = v.rowTop - G.gap / 2 + off;
      const myU = u.rowBottom + G.gap / 2 + off;
      const skip = [u.id, v.id];
      let pts;
      if (!hits(u.cx, u.bottom, u.cx, myV, skip)) pts = [[u.cx, u.bottom], [u.cx, myV], [v.cx, myV], [v.cx, v.top]];
      else if (!hits(v.cx, myU, v.cx, v.top, skip)) pts = [[u.cx, u.bottom], [u.cx, myU], [v.cx, myU], [v.cx, v.top]];
      else {
        const lx = xL - (++leftUsed) * G.lane + 2;
        pts = [[u.cx, u.bottom], [u.cx, myU], [lx, myU], [lx, myV], [v.cx, myV], [v.cx, v.top]];
      }
      out.push(Object.assign({}, e, { pts: simplify(pts), lab: e.label ? { x: v.cx, y: v.top - 7, a: 'middle' } : null }));
    });
    backs.forEach((e, k) => {
      const u = nodes[e.from];
      const v = nodes[e.to];
      const lane = xR + 8 + k * G.lane;
      const exitY = u.rowBottom + 9;
      const pts = [[u.cx, u.bottom], [u.cx, exitY], [lane, exitY]];
      if (v.kind === 'task' && v.col === v.rowN - 1) pts.push([lane, v.cy], [v.sx + v.sw, v.cy]);
      else pts.push([lane, v.rowTop - 9], [v.cx, v.rowTop - 9], [v.cx, v.top]);
      out.push(Object.assign({}, e, { pts: simplify(pts), lab: e.label ? { x: lane - 4, y: exitY + 12, a: 'end' } : null }));
    });
    const H = Math.max(...all.map((n) => n.box.y + n.box.h)) + G.pad + (nBack ? 12 : 0) + 6;
    return { width: W, height: Math.ceil(H), nodes, edges: out, leftUsed, xL, xR };
  }
}

function simplify(pts) {
  const p = pts.filter((q, i) => i === 0 || q[0] !== pts[i - 1][0] || q[1] !== pts[i - 1][1]);
  return p.filter((q, i) => {
    if (i === 0 || i === p.length - 1) return true;
    const a = p[i - 1];
    const b = p[i + 1];
    return !((a[0] === q[0] && q[0] === b[0]) || (a[1] === q[1] && q[1] === b[1]));
  });
}


const PG = { head: 32, tw: 110, gw: 36, ew: 30, lw: 84, gap: 24, tr: 6, tv: 16, mTop: 18, mBot: 34, cw: 7, lh: 14 };

function pool(proc) {
  const { by, order, E, rank } = graph(proc);
  const roles = proc.roles.filter((r) => proc.steps.some((s) => roleOf(s) === r.id));
  proc.steps.forEach((s) => { if (!roles.some((r) => r.id === roleOf(s))) roles.push({ id: roleOf(s), name: roleOf(s) === SYS ? SYS_NAME : roleOf(s) }); });
  const nodes = {};
  const rows = [];
  const colW = [];
  const cell = {};
  const lanes = roles.map((r) => {
    const first = rows.length;
    const ids = order.filter((id) => roleOf(by[id]) === r.id);
    ids.forEach((id) => {
      const s = by[id];
      const row = first + ids.filter((o) => rank[o] === rank[id]).indexOf(id);
      while (rows.length <= row) rows.push({ ids: [] });
      rows[row].ids.push(id);
      cell[row + ':' + rank[id]] = id;
      const n = nodes[id] = { id, kind: s.kind, col: rank[id], row, pool: true };
      if (s.kind === 'task') {
        n.sw = n.bw = PG.tw;
        n.lines = wrap(s.name, Math.floor((PG.tw - 16) / PG.cw), 9);
        n.sh = Math.max(56, n.lines.length * PG.lh + 14);
        n.up = n.sh / 2;
      } else {
        n.sw = n.sh = s.kind === 'decision' ? PG.gw : PG.ew;
        n.lines = wrap(s.name, Math.floor(PG.lw / PG.cw), 9);
        n.bw = Math.max(n.sw, 2 * Math.ceil(Math.max(...n.lines.map((l) => l.length)) * PG.cw / 2));
        n.a = s.auto ? 18 : 0;
        n.up = n.sh / 2 + 4 + n.a + n.lines.length * PG.lh;
      }
      colW[n.col] = Math.max(colW[n.col] || 0, n.bw);
    });
    return { r, first, last: rows.length - 1, ids };
  });

  // G — зазор за столбцом, H/F — над/под рядом. Последнее число — дорожка.
  const plans = E.map((e) => {
    const u = nodes[e.from];
    const v = nodes[e.to];
    const yu = ['Y', u.id];
    const yv = ['Y', v.id];
    if (e.back) {
      const xu = ['C', u.id];
      const xv = ['C', v.id];
      const h1 = ['F', u.row, 0];
      const g = ['G', v.col, 0];
      const p = [[xu, ['B', u.id]], [xu, h1]];
      if (u === v) return p.concat([[g, h1], [g, yu], [['R', u.id], yu]]);
      if (u.row === v.row) return p.concat([[xv, h1], [xv, ['B', v.id]]]);
      const h2 = ['F', v.row, 0];
      return p.concat([[g, h1], [g, h2], [xv, h2], [xv, ['B', v.id]]]);
    }
    const R = [['R', u.id], yu];
    const L = [['L', v.id], yv];
    let free = u.row === v.row;
    for (let c = u.col + 1; free && c < v.col; c++) free = !cell[u.row + ':' + c];
    if (free) return [R, L];
    const g1 = ['G', u.col, 0];
    if (v.col === u.col + 1) return [R, [g1, yu], [g1, yv], L];
    const g2 = ['G', v.col - 1, 0];
    const h = v.row > u.row ? ['H', v.row, 0] : ['F', v.row, 0];
    return [R, [g1, yu], [g1, h], [g2, h], [g2, yv], L];
  });
  const lists = { G: {}, H: {}, F: {} };
  const sym = (r) => (r[0] === 'G' ? 2 * r[1] + 2 : r[0] === 'H' ? 2 * r[1] : r[0] === 'F' ? 2 * r[1] + 1.5 : r[0] === 'C' ? 2 * nodes[r[1]].col + 1 : 2 * nodes[r[1]].row + 1);
  plans.forEach((pts, i) => pts.forEach((b, k) => {
    const a = pts[k - 1];
    const j = a && (a[0] === b[0] && a[0][0] === 'G' ? 1 : a[1] === b[1] && /[HF]/.test(a[1][0]) ? 0 : -1);
    if (!(j >= 0)) return;
    const ref = a[1 - j];
    const p = sym(a[j]);
    const q = sym(b[j]);
    (lists[ref[0]][ref[1]] || (lists[ref[0]][ref[1]] = [])).push({ e: E[i], ref, lo: Math.min(p, q), hi: Math.max(p, q), last: k === pts.length - 2 });
  }));
  const assign = (list) => {
    const tr = [];
    (list || []).sort((a, b) => b.hi - b.lo - (a.hi - a.lo) || a.lo - b.lo).forEach((s) => {
      let t = 0;
      while ((tr[t] || []).some((o) => o.e !== s.e && Math.max(o.lo, s.lo) <= Math.min(o.hi, s.hi) && !(o.last && s.last && o.e.to === s.e.to))) t++;
      (tr[t] || (tr[t] = [])).push(s);
      s.ref[2] = t;
    });
    return tr.length;
  };
  const lw = (e) => e.label.length * PG.cw + 4;
  const need = [];
  E.forEach((e, i) => {
    const g = plans[i].length > 2 ? nodes[e.to].col - 1 : nodes[e.from].col;
    if (e.label && !e.back && (plans[i].length > 2 || nodes[e.to].col === g + 1)) need[g] = Math.max(need[g] || 0, Math.ceil(lw(e)) + 10);
  });
  const X0 = 2 * PG.head + 16;
  const colX = [];
  const gapX = [];
  let x = X0;
  colW.forEach((w, c) => {
    colX[c] = x;
    const n = assign(lists.G[c]);
    const k = need[c] || 0;
    gapX[c] = { l: x + w, w: Math.max(c < colW.length - 1 ? PG.gap : 20, 24 + (n - 1) * PG.tv, k && 12 + n * PG.tv + k), n, k };
    x += w + gapX[c].w;
  });
  const W = x;
  const hOf = (l) => {
    let h = 0;
    for (let k = l.first; k <= l.last; k++) h += rows[k].h;
    return h;
  };
  rows.forEach((r) => {
    r.up = Math.max(...r.ids.map((id) => nodes[id].up));
    r.h = PG.mTop + r.up + Math.max(...r.ids.map((id) => nodes[id].sh / 2)) + PG.mBot;
  });
  lanes.forEach((l) => { rows[l.last].h += Math.max(0, Math.ceil((String(l.r.name).length / 2 + 2) * PG.cw + 16) - hOf(l)); });
  const band = {};
  let y = 0;
  const put = (b, k) => { const n = assign(lists[b][k]); band[b + k] = y; y += n ? 6 + n * PG.tr : 0; };
  rows.concat([null]).forEach((r, k) => {
    put('H', k);
    if (!r) return;
    r.cy = y + PG.mTop + r.up;
    y += r.h;
    put('F', k);
  });
  const H = y;
  Object.values(nodes).forEach((n) => {
    n.cx = colX[n.col] + colW[n.col] / 2;
    n.cy = rows[n.row].cy;
    n.sx = n.cx - n.sw / 2;
    n.sy = n.cy - n.sh / 2;
    n.top = n.cy - n.up;
    n.bottom = n.sy + n.sh;
    n.box = { x: n.cx - n.bw / 2, y: n.top, w: n.bw, h: n.up + n.sh / 2 };
    if (n.kind !== 'task') {
      Object.assign(n, { tx: 0, ty: -n.sh / 2 - 7 - n.a - (n.lines.length - 1) * PG.lh, ta: 'middle' });
      n.label = { x: n.box.x, y: n.top, w: n.bw, h: n.lines.length * PG.lh + 2 };
    }
  });
  const X = (r) => {
    const n = nodes[r[1]];
    const g = gapX[r[1]];
    return r[0] === 'G' ? g.l + (g.k ? 12 : Math.round((g.w - (g.n - 1) * PG.tv) / 2)) + r[2] * PG.tv : r[0] === 'R' ? n.cx + n.sw / 2 : r[0] === 'L' ? n.sx : n.cx;
  };
  const Y = (r) => (/[HF]/.test(r[0]) ? band[r[0] + r[1]] + 6 + r[2] * PG.tr : r[0] === 'B' ? nodes[r[1]].bottom : nodes[r[1]].cy);
  const out = E.map((e, i) => Object.assign({}, e, { pts: simplify(plans[i].map((p) => [X(p[0]), Y(p[1])])) }));

  // Ближайшее свободное место для подписи.
  const hit = (a, b, m) => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m;
  const busy = [];
  Object.values(nodes).forEach((n) => { busy.push({ x: n.sx, y: n.sy, w: n.sw, h: n.sh, m: 2 }, Object.assign({ m: 2 }, n.label || n.box)); });
  out.forEach((e) => e.pts.forEach((p, i) => {
    const q = e.pts[i - 1];
    if (q) busy.push({ x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(p[0] - q[0]), h: Math.abs(p[1] - q[1]), m: 0 });
  }));
  out.forEach((e) => {
    if (!e.label) return;
    const w = lw(e);
    const at = (i) => {
      const a = e.pts[i];
      const b = e.pts[i + 1];
      const d = b[0] > a[0] ? 1 : -1;
      const ly = b[1] > a[1] ? a[1] + 14 : a[1] - 6;
      return a[1] === b[1] ? [[a[0] + 5 * d, a[1] - 5, d], [a[0] + 5 * d, a[1] + 13, d]] : [[a[0] + 5, ly, 1], [a[0] - 5, ly, -1]];
    };
    const z = e.pts[e.pts.length - 1];
    const end = [[z[0] - 4, z[1] - 5, -1]];
    const cand = e.back ? at(0).concat(at(1)) : e.pts.length < 3 ? at(0).concat(end) : end.concat(at(1), at(0));
    const rect = (q) => ({ x: q[2] > 0 ? q[0] : q[0] - w, y: q[1] - 10, w, h: 14, m: 1 });
    const q = cand.find((c) => { const r = rect(c); return r.x >= X0 - 12 && r.x + w <= W && !busy.some((b) => hit(r, b, b.m)); }) || cand[0];
    e.lab = { x: q[0], y: q[1], a: q[2] > 0 ? 'start' : 'end' };
    busy.push(e.labBox = rect(q));
  });
  const laneOut = lanes.map((l, i) => {
    const y0 = band['H' + l.first];
    const h = (i === lanes.length - 1 ? H : band['H' + (l.last + 1)]) - y0;
    const ids = l.ids.slice().sort((a, b) => nodes[a].col - nodes[b].col || nodes[a].row - nodes[b].row);
    return { id: 'Lane_' + l.r.id, role: l.r.id, name: l.r.name, x: PG.head, y: y0, w: W - PG.head, h, ids, lines: wrap(l.r.name, Math.floor((h - 16) / PG.cw), 2) };
  });
  return { pool: true, width: W, height: H, head: PG.head, nodes, edges: out, lanes: laneOut };
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const toward = (p, q, k) => p.map((x, i) => x + (q[i] - x) * k);

function pathD(pts, r = 6) {
  const xy = (p) => p.map((x) => x.toFixed(1)).join(' ');
  let d = 'M' + xy(pts[0]);
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i], a = pts[i - 1], b = pts[i + 1];
    if (!b) return d + 'L' + xy(p);
    const u = distance(p, a), v = distance(p, b);
    const k = Math.min(r, u / 2, v / 2);
    d += 'L' + xy(toward(p, a, k / u)) + 'Q' + xy(p) + ' ' + xy(toward(p, b, k / v));
  }
  return d;
}

function along(pts, t) {
  const len = pts.reduce((sum, p, i) => i ? sum + distance(p, pts[i - 1]) : 0, 0);
  let d = Math.max(0, Math.min(1, t)) * len;
  for (let i = 1; i < pts.length; i++) {
    const l = distance(pts[i], pts[i - 1]);
    if (d <= l || i === pts.length - 1) return toward(pts[i - 1], pts[i], l ? Math.min(1, d / l) : 0);
    d -= l;
  }
  return pts[0];
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* Сжатое время: точка — thin заявок, обслуживается в thin раз дольше. */
function createSim(proc, res, lay, opts) {
  opts = opts || {};
  const A = res.A;
  const by = index(proc);
  const rand = rng(opts.seed || 7);
  const maxDots = opts.maxDots || 60;
  const cap = opts.cap || 400;
  const showQ = 12;
  const lam = A.perMonth / A.hoursPerPerson;
  const base = Math.max(1, Object.values(res.steps).reduce((sum, s) => sum + s.v * (s.minutes / 60 + s.wait), 0));
  const thin = Math.max(1, (lam * base) / 24);
  const k = Math.max(0.25, base / 12);
  const minTravel = 0.55 * k;
  const outE = {};
  res.edges.forEach((e) => {
    const le = lay.edges.find((x) => x.from === e.from && x.to === e.to && x.label === e.label);
    if (!le) return;
    (outE[e.from] || (outE[e.from] = [])).push({ e, pts: le.pts, wait: edgeWait(by[e.from], by[e.to], A) });
  });
  const expo = (m) => -m * Math.log(1 - rand() * 0.999999);
  const toks = [];
  const busy = {};
  const queue = {};
  let now = 0;
  let nextArr = 0;
  let seq = 0;
  const ext = externals(proc);
  const servers = (r) => (r === SYS || ext.has(r) ? Infinity : peopleOf(A, r));

  function move(t, sid) {
    const list = outE[sid] || [];
    if (!list.length) { t.dead = true; return; }
    let x = rand();
    let pick = list[list.length - 1];
    for (const o of list) { if ((x -= o.e.p) <= 0) { pick = o; break; } }
    t.st = 'move';
    t.edge = pick;
    t.t0 = now;
    t.until = now + Math.max(pick.wait, minTravel);
  }
  function arrive(t, sid) {
    const s = by[sid];
    if (!isWork(s)) { if (s.kind === 'end') t.dead = true; else move(t, sid); return; }
    const r = roleOf(s);
    t.step = sid;
    if ((busy[r] || 0) < servers(r)) serve(t, sid);
    else { t.st = 'queue'; (queue[r] || (queue[r] = [])).push(t); }
  }
  function serve(t, sid) {
    const r = roleOf(by[sid]);
    busy[r] = (busy[r] || 0) + 1;
    t.st = 'serve';
    t.step = sid;
    t.t0 = now;
    t.until = now + expo((res.steps[sid].minutes / 60) * thin);
  }
  function advanceHours(h) {
    const T = now + h;
    for (let guard = 0; guard < 20000; guard++) {
      let ev = null;
      for (const t of toks) if (!t.dead && t.st !== 'queue' && t.until <= T && (!ev || t.until < ev.until)) ev = t;
      if (nextArr <= T && (!ev || nextArr < ev.until)) {
        now = nextArr;
        nextArr += expo(thin / lam);
        if (toks.length < cap) { const t = { id: ++seq }; toks.push(t); arrive(t, startOf(proc).id); }
        continue;
      }
      if (!ev) break;
      now = ev.until;
      if (ev.st === 'move') arrive(ev, ev.edge.e.to);
      else if (ev.st === 'serve') {
        const r = roleOf(by[ev.step]);
        busy[r]--;
        move(ev, ev.step);
        const q = queue[r];
        if (q && q.length) { const nt = q.shift(); serve(nt, nt.step); }
      }
      for (let i = toks.length - 1; i >= 0; i--) if (toks[i].dead) toks.splice(i, 1);
    }
    now = T;
  }
  advanceHours(base * 1.5);

  return {
    speed: k,
    thin,
    advance(sec) { advanceHours(Math.min(sec, 0.1) * k); },
    count() { return toks.length; },
    snapshot() {
      const dots = [];
      const more = {};
      const queues = {};
      const add = (x, y, kind, e) => { if (dots.length < maxDots) dots.push({ x, y, kind, e }); };
      const perStep = {};
      Object.keys(queue).forEach((r) => queue[r].forEach((t) => { (perStep[t.step] || (perStep[t.step] = [])).push(t); }));
      Object.keys(perStep).forEach((sid) => {
        const n = lay.nodes[sid];
        queues[sid] = perStep[sid].length;
        if (!n) return;
        perStep[sid].forEach((t, i) => { if (i < showQ) add(n.sx + 4 + i * 6.5, n.top - 7, res.steps[sid].level !== 'ok' ? 'queue' : 'wait'); });
        if (perStep[sid].length > showQ) more[sid] = perStep[sid].length - showQ;
      });
      const serving = {};
      toks.forEach((t) => {
        if (t.st !== 'serve') return;
        const n = lay.nodes[t.step];
        const j = (serving[t.step] = (serving[t.step] || 0) + 1) - 1;
        if (n) add(n.kind === 'task' ? n.sx + n.sw - 8 - j * 7 : n.cx - j * 7, n.kind === 'task' ? n.sy + n.sh - 8 : n.cy, 'serve');
      });
      const on = new Map();
      toks.forEach((t) => {
        if (t.st !== 'move') return;
        const p = along(t.edge.pts, (now - t.t0) / Math.max(1e-9, t.until - t.t0));
        const a = on.get(t.edge) || [];
        if (a.some((q) => distance(q, p) < 12)) return;
        on.set(t.edge, a.concat([p]));
        add(p[0], p[1], 'move', t.edge.e);
      });
      return { dots, more, queues };
    },
  };
}


const esc = (s) => String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);

function toBpmn(proc, opts) {
  const P = pool(proc);
  const title = esc((proc.title || 'Процесс') + (opts?.mode ? ' · ' + opts.mode : ''));
  const lines = [`<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:collaboration id="Collaboration_1">
    <bpmn:participant id="Participant_1" name="${title}" processRef="Process_1" />
  </bpmn:collaboration>
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:laneSet id="LaneSet_1">`];
  const add = (line) => lines.push(line);
  for (const l of P.lanes) {
    add(`      <bpmn:lane id="${l.id}" name="${esc(l.name)}">`);
    for (const id of l.ids) add(`        <bpmn:flowNodeRef>${id}</bpmn:flowNodeRef>`);
    add('      </bpmn:lane>');
  }
  add('    </bpmn:laneSet>');
  for (const s of proc.steps) {
    const tag = s.kind === 'start' ? 'startEvent' : s.kind === 'end' ? 'endEvent' : s.kind === 'decision' ? 'exclusiveGateway' : s.auto ? 'serviceTask' : 'task';
    add(`    <bpmn:${tag} id="${s.id}" name="${esc(s.name)}">`);
    if (s.quote) add(`      <bpmn:documentation>${esc(s.quote)}</bpmn:documentation>`);
    add(`    </bpmn:${tag}>`);
  }
  for (const e of P.edges) {
    const label = e.label ? ` name="${esc(e.label)}"` : '';
    add(`    <bpmn:sequenceFlow id="${e.id}"${label} sourceRef="${e.from}" targetRef="${e.to}" />`);
  }
  add(`  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1">
    <bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Collaboration_1">`);
  const round = Math.round;
  const box = (x, y, w, h) => `<dc:Bounds x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" />`;
  const lab = (r) => r ? `<bpmndi:BPMNLabel>${box(r.x, r.y, r.w, r.h)}</bpmndi:BPMNLabel>` : '';
  const draw = (tag, id, xml, attr = '') =>
    add(`      <bpmndi:BPMN${tag} id="${id}_di" bpmnElement="${id}"${attr}>${xml}</bpmndi:BPMN${tag}>`);
  const lane = (id, xml) => draw('Shape', id, xml, ' isHorizontal="true"');
  lane('Participant_1', box(0, 0, P.width, P.height));
  for (const l of P.lanes) lane(l.id, box(l.x, l.y, l.w, l.h));
  for (const s of proc.steps) {
    const n = P.nodes[s.id];
    draw('Shape', s.id, box(n.sx, n.sy, n.sw, n.sh) + lab(n.label), s.kind === 'decision' ? ' isMarkerVisible="true"' : '');
  }
  for (const e of P.edges) {
    const pts = e.pts.map(([x, y]) => `<di:waypoint x="${round(x)}" y="${round(y)}" />`);
    draw('Edge', e.id, pts.join('') + lab(e.labBox));
  }
  add(`    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`);
  return lines.join('\n') + '\n';
}

return {
  DEFAULTS, SYS, SYS_NAME, OVER_DAYS,
  assume, applyAnswers, withAnswers, report, payback, externals, edges, visits, calc, actions, after, minutesOf, rawMinutes, edgeWait,
  wrap, layout, pool, pathD, along, rng, createSim, toBpmn,
};
});
