/* learner.js — shared self-learning engine + "Learned" panel for Icing
   and Diamond IQ Premium (The Key embeds its own copy).
   Every pick in a learner's record comes from a model trained only on games
   before that pick (walk-forward); factors are kept only when they improve
   predictions on games held out from training. */
/* Instances:
   { date, key, kind, gm, name, line, px:{oP,uP,oOpen,openLine}, f:{feature: number}, act, y }
   y = 1 when the over won. One model per kind, factors chosen on held-out
   games, walk-forward record, Safest/Value picks over sides you can bet. */
const ENG = (function(){
  const imp = a => (a == null || !isFinite(a) || a === 0) ? null : (a < 0 ? -a / (-a + 100) : 100 / (a + 100));
  const pay = a => a < 0 ? 100 / -a : a / 100;
  const clampP = p => Math.min(0.995, Math.max(0.005, p));
  const logit = p => { p = clampP(p); return Math.log(p / (1 - p)); };
  const sig = z => 1 / (1 + Math.exp(-z));
  const avg = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
  function poisGt(lam, line){ let c = 0, t = Math.exp(-lam); for (let k = 0; k <= Math.floor(line); k++){ c += t; t *= lam / (k + 1); } return 1 - c; }
  /* DraftKings' no-vig chance of the over (over-only price: strip ~4.5% vig). */
  function dkOver(px){ const a = imp(px.oP), b = px.uP != null ? imp(px.uP) : null; return a == null ? null : (b != null ? a / (a + b) : a / 1.045); }
  function fit(rows, feats, l2){
    const k = feats.length + 1, mu = [], sd = [];
    feats.forEach((f, j) => { const v = rows.map(r => r.f[f]); const m = avg(v); mu[j] = m; sd[j] = Math.sqrt(avg(v.map(x => (x - m) * (x - m)))) || 1; });
    const X = rows.map(r => [1].concat(feats.map((f, j) => (r.f[f] - mu[j]) / sd[j]))), y = rows.map(r => r.y);
    const w = new Array(k).fill(0);
    for (let it = 0; it < 25; it++){
      const g = new Array(k).fill(0), H = Array.from({ length: k }, () => new Array(k).fill(0));
      for (let i = 0; i < X.length; i++){
        let z = 0; for (let j = 0; j < k; j++) z += X[i][j] * w[j];
        const p = 1 / (1 + Math.exp(-z)), q = p * (1 - p);
        for (let a = 0; a < k; a++){ g[a] += (p - y[i]) * X[i][a]; for (let b = a; b < k; b++) H[a][b] += q * X[i][a] * X[i][b]; }
      }
      for (let a = 1; a < k; a++){ g[a] += l2 * w[a]; H[a][a] += l2; }
      for (let a = 0; a < k; a++) for (let b = 0; b < a; b++) H[a][b] = H[b][a];
      const st = solve(H, g); let mx = 0;
      for (let a = 0; a < k; a++){ w[a] -= st[a]; mx = Math.max(mx, Math.abs(st[a])); }
      if (mx < 1e-6) break;
    }
    return { feats, mu, sd, w, n: rows.length };
  }
  function solve(A, b){
    const n = b.length, M = A.map((r, i) => r.concat([b[i]]));
    for (let c = 0; c < n; c++){
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      const t = M[c]; M[c] = M[p]; M[p] = t; const d = M[c][c] || 1e-12;
      for (let r = 0; r < n; r++){ if (r === c) continue; const f = M[r][c] / d; for (let j = c; j <= n; j++) M[r][j] -= f * M[c][j]; }
    }
    return M.map((r, i) => r[n] / (r[i] || 1e-12));
  }
  const predict = (m, f) => { let z = m.w[0]; m.feats.forEach((k, j) => { z += m.w[j + 1] * (f[k] - m.mu[j]) / m.sd[j]; }); return sig(z); };
  const logLoss = (m, rows) => -rows.reduce((s, r) => { const p = clampP(predict(m, r.f)); return s + (r.y ? Math.log(p) : Math.log(1 - p)); }, 0) / rows.length;
  /* Greedy forward selection: fit on the older 75% of dates, score on the newest 25%. */
  function select(rows, pool, start){
    const ds = [...new Set(rows.map(r => r.date))].sort(), cut = ds[Math.floor(ds.length * 0.75)];
    const tr = rows.filter(r => r.date < cut), va = rows.filter(r => r.date >= cut);
    if (!tr.length || !va.length) return { feats: start.slice() };
    let chosen = start.slice(), best = logLoss(fit(tr, chosen, 1), va);
    for (;;){
      let pick = null, pickLL = best;
      for (const f of pool){ if (chosen.includes(f)) continue; const ll = logLoss(fit(tr, chosen.concat([f]), 1), va); if (ll < pickLL - 0.0003){ pick = f; pickLL = ll; } }
      if (!pick) break; chosen.push(pick); best = pickLL;
    }
    return { feats: chosen };
  }
  const startOf = rows => rows.some(r => r.f.hasDk) ? ['dk'] : ['mdl'];
  function walk1(inst, pool, minTrain){
    const dates = [...new Set(inst.map(r => r.date))].sort(), out = [];
    let model = null, next = null;
    for (const D of dates){
      if (!model || next === '' || D >= next){
        const tr = inst.filter(r => r.date < D);
        if (tr.length < minTrain) continue;
        model = fit(tr, select(tr, pool, startOf(tr)).feats, 1);
        if (/^\d{4}-\d{2}-\d{2}$/.test(D)){ const t = new Date(D + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + 7); next = t.toISOString().slice(0, 10); } else next = '';   // weekly labels (NFL): refit every week
      }
      for (const r of inst) if (r.date === D) out.push({ r, p: predict(model, r.f) });
    }
    return out;
  }
  const kindsOf = all => [...new Set(all.map(r => r.kind))];
  function walk(all, pool, minTrain){ const out = []; for (const k of kindsOf(all)) out.push.apply(out, walk1(all.filter(r => r.kind === k), pool, minTrain || 800)); return out; }
  function trainAll(all, pool, minRows){
    const models = {};
    for (const k of kindsOf(all)){ const inst = all.filter(r => r.kind === k); if (inst.length < (minRows || 400)) continue; models[k] = fit(inst, select(inst, pool, startOf(inst)).feats, 1); }
    return models;
  }
  /* One Safest and one Value pick per r.key, from the sides DraftKings lets you bet. */
  function picks(preds){
    const by = {};
    for (const x of preds) for (const over of [true, false]){
      const price = over ? x.r.px.oP : x.r.px.uP; if (price == null) continue;
      const be = imp(price); if (be == null) continue;
      const ch = over ? x.p : 1 - x.p;
      const c = { r: x.r, over, ch, be, edge: ch - be, price, hit: x.r.act == null ? null : (over ? x.r.act > x.r.line : x.r.act < x.r.line) };
      const b = by[x.r.key] = by[x.r.key] || {};
      if (!b.safe || c.ch > b.safe.ch) b.safe = c;
      if (c.edge > 0 && (!b.value || c.edge > b.value.edge)) b.value = c;
    }
    return Object.values(by);
  }
  /* Hit rate of graded Safest picks when each factor is high vs low.
     align: factors stored as logits of the over -> read for the side picked. */
  function factorReport(pk, models, pool, words, align){
    const S = pk.map(b => b.safe).filter(c => c && c.hit != null), rows = [];
    for (const f of pool){
      const v = S.map(c => { let x = c.r.f[f]; if (align[f]){ x = align[f] === 'logit' ? sig(x) : x; if (!c.over) x = 1 - x; } return { x, hit: c.hit }; }).sort((a, b) => a.x - b.x);
      if (v.length < 60) continue;
      const t = Math.floor(v.length / 3), lo = v.slice(0, t), hi = v.slice(v.length - t);
      if (lo[lo.length - 1].x === hi[0].x) continue;
      const rate = a => a.filter(z => z.hit).length / a.length;
      const usedBy = Object.keys(models).filter(k => models[k].feats.includes(f));
      rows.push({ f, word: (words[f] || f) + (align[f] ? ' (for the side picked)' : ''), hi: Math.round(100 * rate(hi)), lo: Math.round(100 * rate(lo)), n: t, used: usedBy.length > 0, usedBy });
    }
    return rows.sort((a, b) => Math.abs(b.hi - b.lo) - Math.abs(a.hi - a.lo));
  }
  function lineSet(s){
    const lines = {}; let fullP = null;
    if (s.line != null && s.o != null){ lines[s.line] = { oP: s.o, uP: s.u != null ? s.u : null, oOpen: s.oOpen, openLine: s.openLine }; fullP = dkOver(lines[s.line]); }
    for (const ms of s.ms || []){
      if (lines[ms.line]) continue;
      const p = imp(ms.o);
      if (fullP != null && p != null && ((ms.line < s.line && p / 1.045 < fullP) || (ms.line > s.line && p / 1.045 > fullP))) continue;
      lines[ms.line] = { oP: ms.o, uP: null, oOpen: ms.oOpen, openLine: ms.openLine };
    }
    return lines;
  }
  /* Price features shared by every app. */
  function priceFeats(px, L){
    const d = dkOver(px), dO = imp(px.oP), dOpen = px.oOpen != null ? imp(px.oOpen) : null;
    return { dk: d != null ? logit(d) : 0, hasDk: d != null ? 1 : 0, lineMove: px.openLine != null ? L - px.openLine : 0, priceMove: (dOpen != null && dO != null) ? dO - dOpen : 0, line: L };
  }
  return { imp, pay, logit, sig, avg, poisGt, dkOver, fit, predict, logLoss, select, walk, trainAll, picks, factorReport, lineSet, priceFeats };
})();

/* The Learned panel: Safest and Value side by side, each with its record,
   plus "What wins?". o = { L (learner doc), title, words, lists:{safe,value},
   rec(cat) -> {pct,hit,n,per100}|null, th:{safe,value}, open:{}, live,
   loading, pickText(c), accent, esc } */
/* The success bar every Super Lock must clear, and the props bar that meets it:
   the loosest chance cutoff whose graded walk-forward record still hits at
   least TARGET% (over MIN_N+ picks). Same rule as the Board's solver, so the
   apps, the grading run and Super Locks all land on the same number. */
ENG.TARGET = 80; ENG.MIN_N = 30;
ENG.autoTh = function(pool, target, minN){
  target = target || ENG.TARGET; minN = minN || ENG.MIN_N;
  const arr = pool.slice().sort((a, b) => b.m - a.m);
  let hits = 0, best = null;
  for (let i = 0; i < arr.length; i++){
    if (arr[i].h) hits++;
    const n = i + 1;
    if (n < minN) continue;
    if (i + 1 < arr.length && arr[i + 1].m === arr[i].m) continue;
    if (100 * hits / n >= target) best = arr[i].m;
  }
  return best;
};
/* PROVEN BARS — how every bet type gets more accurate on its own.
   A bar is picked on the older 70% of graded days, then must still hit the
   target on the newest 30% it never saw. Only a bar that passes is used, so a
   lucky stretch can't set a bar that won't hold up. Every grading run
   recomputes it from the season so far: as more days are graded and the
   models improve, bars appear, tighten or loosen by themselves.
   pool: [{ m: metric, h: hit, d: date or week label }] -> { bar, hit, n } | null */
ENG.FWD_MIN = 15;
ENG.provenBar = function(pool, target, minN){
  target = target || ENG.TARGET; minN = minN || ENG.MIN_N;
  const ds = [...new Set(pool.map(x => x.d))].sort();
  if (ds.length < 10) return null;
  const cut = ds[Math.floor(ds.length * 0.7)], old = pool.filter(x => x.d < cut);
  // A bar that falls short on the newer days gets stricter (picked for a
  // higher target on the older ones) — it never gets looser.
  for (const margin of [0, 2, 4]){
    const bar = ENG.autoTh(old, target + margin, minN);
    if (bar == null) return null;
    const fwd = pool.filter(x => x.d >= cut && x.m >= bar);
    if (fwd.length < ENG.FWD_MIN) return null;
    if (100 * fwd.filter(x => x.h).length / fwd.length < target) continue;
    const all = pool.filter(x => x.m >= bar);
    return { bar, hit: all.filter(x => x.h).length, n: all.length };
  }
  return null;
};
/* Every bet type's proven bar from graded units by date: { cat: bar }. */
ENG.bars = function(unitsByDate, cats){
  const by = {};
  for (const d in unitsByDate) for (const u of unitsByDate[d] || []){
    if (!u || u.metric == null || u.hit == null || (cats && cats.indexOf(u.cat) < 0)) continue;
    (by[u.cat] = by[u.cat] || []).push({ m: u.metric, h: !!u.hit, d });
  }
  const out = {};
  for (const c in by){ const b = ENG.provenBar(by[c]); if (b) out[c] = b.bar; }
  return out;
};
/* The props bar: lrnSafe's proven bar, or null when none holds up. */
ENG.lrnTh = function(unitsByDate){ const b = ENG.bars(unitsByDate, ['lrnSafe']).lrnSafe; return b != null ? b : null; };
ENG.isOwner = function(){
  try { const m = JSON.parse(localStorage.getItem('board_member_v3') || 'null'); const n = String((m && m.name) || '').trim().toLowerCase(); return n === 'admin' || n === 'jaren eells'; } catch (e){ return false; }
};
/* PLAYER PROPS: one line closed; open = two tabs (Most likely / Bigger payout),
   each a plain list — the bet, DraftKings' line, the chance. No explanations:
   the numbers say it. */
/* A published Super Lock ({cat, gm, desc, metric}) as a panel row, so a game
   that has started shows the picks it was published with, in the app and in
   Super Locks alike. Reads both apps' desc formats:
   "Name — UNDER 0.5 assists (DK -750)" and "Name OVER 1.5 steals (learned 88% · DK -200)". */
/* DraftKings' price for a side, from the stored price set of one stat
   ({line, o, u, ms[]}): the exact line's over/under price, or an over-only
   milestone at that line. null when DraftKings posted no price there. */
ENG.pxFor = function(S, line, over){
  if (!S || line == null) return null;
  const x = ENG.lineSet(S)[line];
  if (!x) return null;
  const v = over ? x.oP : x.uP;
  return v != null && isFinite(+v) ? +v : null;
};
/* An American price as shown everywhere: −165 / +200. */
ENG.am = function(v){ v = +v; return isFinite(v) && v !== 0 ? (v > 0 ? '+' + Math.round(v) : '\u2212' + Math.round(-v)) : ''; };
ENG.pxTag = function(v){ const t = ENG.am(v); return t ? '<span class="pxt" style="font-variant-numeric:tabular-nums;font-weight:700;color:rgba(255,255,255,.62);margin-right:9px;white-space:nowrap">' + t + '</span>' : ''; };
ENG.pubPick = function(l){
  const d = String((l && l.desc) || '');
  const m = d.match(/^(.*?)(?:\s+\u2014\s+|\s+)((?:OVER|UNDER)\s+[\d.]+\s+[A-Za-z]+(?:\s+(?:yds|yards|tds))?|1\+\s*[A-Za-z]+|anytime goal)/i);
  if (!m) return null;
  const px = d.match(/DK\s*([+\-\u2212]?\d+)/);
  return { r: { name: m[1].trim(), gm: l.gm || '', key: 'pub:' + d }, ch: (+l.metric || 0) / 100, price: px ? +px[1].replace('\u2212', '-') : null,
    over: !/^UNDER/i.test(m[2]), _txt: m[2], hit: null, edge: 0, be: 0, pub: true };
};
ENG.sectionHtml = function(o){
  { const pt = o.pickText; o = Object.assign({}, o, { pickText: c => c._txt || pt(c) }); }   // published rows carry their own text
  const A = o.accent || '#b48cff', esc = o.esc || (s => String(s == null ? '' : s));
  const L = o.L, panelOpen = !!o.open.panel, tab = o.open.value ? 'value' : 'safe';
  const recTxt = k => { const r = o.rec(k); return r ? '<b style="color:' + (r.per100 != null && r.per100 >= 0 ? 'var(--green,#39d98a)' : 'var(--text,#fff)') + '">' + r.pct + '%</b>' + (r.px != null ? ' <span class="muted">' + ENG.lineTxt(r.px) + '</span>' : '') : '<span class="muted">\u2014</span>'; };
  let h = '<div class="card" style="border-color:' + A + '44;padding-top:9px;padding-bottom:9px"><div class="lrnhead" data-k="panel" style="cursor:pointer;display:flex;justify-content:space-between;align-items:baseline;gap:8px">' +
    '<span style="font-size:.76rem;font-weight:800;letter-spacing:.08em;color:' + A + '">PLAYER PROPS <span class="muted" style="font-size:.66rem">' + (panelOpen ? '\u25b4' : '\u25be') + '</span></span>' +
    (L && L.models ? '<span style="font-size:.8rem">' + recTxt('lrnSafe') + '</span>' : '') + '</div>';
  if (!panelOpen) return h + '</div>';
  if (!L || !L.models || !Object.keys(L.models).length) return h + '<div class="small muted" style="margin-top:6px">' + (o.loadingModel ? 'Loading\u2026' : 'Nothing today') + '</div></div>';
  const tabBtn = (k, cat, name) => {
    const on = tab === k;
    return '<div' + (on ? '' : ' class="lrnhead" data-k="value"') + ' style="flex:1;cursor:pointer;text-align:center;padding:7px 4px;border-radius:9px;border:1px solid ' + (on ? A : 'rgba(255,255,255,.12)') + ';' + (on ? 'background:' + A + '22' : 'opacity:.7') + '">' +
      '<div style="font-weight:800;font-size:.8rem">' + name + '</div><div style="font-size:.74rem;margin-top:2px">' + recTxt(cat) + '</div></div>';
  };
  h += '<div style="display:flex;gap:8px;margin:9px 0 6px">' + tabBtn('safe', 'lrnSafe', 'Most likely') + tabBtn('value', 'lrnValue', 'Bigger payout') + '</div>';
  /* Most likely: the top of tonight's list; a LOCK is a bet over the bar
     that keeps this list at the success target (its record says so).
     Bigger payout: only what beats DraftKings' price; never a lock. */
  const rs = o.rec('lrnSafe'), safeOk = !!(rs && rs.pct >= ENG.TARGET && rs.n >= ENG.MIN_N);
  const isLock = c => tab === 'safe' && safeOk && Math.round(100 * c.ch) >= o.th.safe;
  const rows = tab === 'safe'
    ? (o.lists.safe || []).slice().sort((a, b) => b.ch - a.ch).slice(0, 60)
    : (o.lists.value || []).filter(c => Math.round(100 * c.edge) >= o.th.value).sort((a, b) => b.edge - a.edge).slice(0, 60);
  if (!o.live) h += '<div class="small muted" style="padding:6px 0 2px;text-align:center">No games today</div>';
  else if (!rows.length) h += '<div class="small muted" style="padding:6px 0 2px;text-align:center">' + (o.loading ? 'Loading\u2026' : 'Nothing today') + '</div>';
  else {
    /* One group per prop type ("Under 0.5 assists", "Anytime goal"), each with
       its own record when the app has one; 5 rows, the rest behind "+N more". */
    const groups = [], byType = {};
    rows.forEach(c => { const t = ENG.propType(o.pickText(c)) || 'Other';
      if (!byType[t]){ byType[t] = { t: t, rows: [] }; groups.push(byType[t]); } byType[t].rows.push(c); });
    // grayed = below the props bar; above it reads normally, and LOCK also needs the prop type's own record
    const row = (c, lk, above) => '<div style="display:flex;gap:8px;align-items:center;border-top:1px solid rgba(255,255,255,.07);padding:6px 0;font-size:.78rem' + (tab === 'safe' && !above ? ';opacity:.45' : '') + '">' +
        '<span style="flex:1;line-height:1.3"><b>' + esc(c.r.name) + '</b> ' + esc(o.pickText(c)) + '</span>' +
        '<span style="min-width:36px;text-align:right;font-weight:800;font-variant-numeric:tabular-nums">' + Math.round(100 * c.ch) + '%</span>' +
        '<span style="min-width:44px;text-align:right;font-variant-numeric:tabular-nums">' + ENG.lineTxt(c.price) + '</span>' +
        (tab === 'safe' ? '<span style="min-width:46px;text-align:right">' + (lk ? '<b style="font-size:.64rem;letter-spacing:.08em;color:#08130b;background:var(--green,#39d98a);border-radius:5px;padding:2px 6px">LOCK</b>' : '') + '</span>' : '') +
        '</div>';
    ENG.orderGroups(groups, g => Math.max.apply(null, g.rows.map(c => tab === 'safe' ? c.ch : c.edge)));
    h += groups.map(g => {
      const tr = o.typeRec ? o.typeRec(g.t) : null;
      const typeOk = !(tr && tr.n >= 20 && tr.pct < ENG.TARGET);   // a prop type with its own record must clear the target on it
      const recHtml = tr && tr.n >= 20 ? '<span style="font-weight:700;color:' + (tr.pct >= ENG.TARGET ? 'var(--green,#39d98a)' : 'var(--muted,#8b96a5)') + '">' + tr.pct + '% \u00b7 ' + tr.n + '</span>' : '';
      const body = g.rows.map((c, i) => (i === 5 ? '<details class="lrnmore"><summary style="list-style:none;cursor:pointer;padding:6px 0 2px;border-top:1px solid rgba(255,255,255,.07);font-size:.72rem;font-weight:700;color:' + A + '">+' + (g.rows.length - 5) + ' more \u25be</summary>' : '') + row(c, isLock(c) && typeOk, Math.round(100 * c.ch) >= o.th.safe)).join('') + (g.rows.length > 5 ? '</details>' : '');
      return '<div style="margin-top:8px"><div style="display:flex;justify-content:space-between;align-items:baseline;font-size:.72rem;font-weight:800;letter-spacing:.04em;padding:2px 0 3px">' +
        '<span>' + esc(g.t) + '</span>' + recHtml + '</div>' + body + '</div>';
    }).join('');
    if (!ENG._lrnCss && typeof document !== 'undefined'){ ENG._lrnCss = 1; const st = document.createElement('style'); st.textContent = '.lrnmore summary::-webkit-details-marker{display:none}.lrnmore[open] summary{display:none}'; document.head.appendChild(st); }
  }
  // the owner's look under the hood
  if (ENG.isOwner() && (L.factors || []).length){
    const F = L.factors;
    h += '<div class="lrnhead" data-k="why" style="cursor:pointer;margin-top:9px;font-size:.7rem;color:var(--muted,#8b96a5)">Owner \u00b7 factors ' + (o.open.why ? '\u25b4' : '\u25be') + '</div>';
    if (o.open.why) h += F.map(r => { const d = r.hi - r.lo;
      return '<div style="display:flex;gap:8px;font-size:.7rem;border-top:1px solid rgba(255,255,255,.06);padding:3px 0"><span style="min-width:12px">' + (r.used ? '\u2713' : '') + '</span><span style="flex:1">' + esc(r.word) + '</span>' +
        '<span style="white-space:nowrap">' + r.hi + '% vs ' + r.lo + '% <span style="color:' + (Math.abs(d) >= 8 ? A : 'var(--muted)') + '">(' + (d >= 0 ? '+' : '') + d + ')</span></span></div>'; }).join('');
  }
  return h + '</div>';
};
/* Walk-forward picks -> graded units (cat lrnSafe / lrnValue) by date. */
ENG.units = function(pk, desc){
  const out = [];
  for (const b of pk){
    if (b.safe && b.safe.hit != null) out.push({ date: b.safe.r.date, u: { cat: 'lrnSafe', metric: Math.round(100 * b.safe.ch), hit: b.safe.hit, game: b.safe.r.gm, px: b.safe.price, desc: desc(b.safe, 'safe') + ' \u2192 ' + b.safe.r.act } });
    if (b.value && b.value.hit != null) out.push({ date: b.value.r.date, u: { cat: 'lrnValue', metric: Math.round(100 * b.value.edge), hit: b.value.hit, game: b.value.r.gm, px: b.value.price, desc: desc(b.value, 'value') + ' \u2192 ' + b.value.r.act } });
  }
  return out;
};
ENG.fmtPx = a => a > 0 ? '+' + a : String(a);
/* The average price of a set of bets, as a betting line (average payout in
   decimal odds, turned back into American): what the record was bet at. */
ENG.avgLine = function(dec, n){
  if (!n) return null;
  const d = dec / n; if (!(d > 1)) return null;
  const a = d >= 2 ? (d - 1) * 100 : -100 / (d - 1);
  return Math.round(a / 5) * 5;
};
ENG.lineTxt = a => a == null ? '' : (a > 0 ? '+' + a : '\u2212' + Math.abs(a));
/* Pre-game DraftKings number for an ESPN prop item (see The Key): a prop last
   updated after tip-off, or a milestone whose rung moved since open, reads its
   opening line and price. */
ENG.preGame = function(it, tip, milestone){
  const o = (it.odds && it.odds.american) || {};
  let after = !tip || !!(it.lastUpdated && String(it.lastUpdated) > tip);
  // (a milestone's "open" is one anchor rung shared by every rung of the ladder,
  //  so a rung that differs from it is normal before tip-off, not a sign of a
  //  live number — treating it as one threw away every rung's real price)
  const t = after ? (it.open && it.open.target) : (it.current && it.current.target);
  const line = t ? +t.value : NaN, am = after ? +o.open : +o.value;
  return isFinite(line) ? { line: line, am: isFinite(am) ? am : null, after: after } : null;
};
/* Collect one priced prop into px[athlete][key]: full lines come over-then-under;
   milestones "N+" are over-only at N - 0.5; yes/no props are over-only at 0.5. */
ENG.addPx = function(px, seen, aid, key, kind, it, tip){
  const pg = ENG.preGame(it, tip, kind === 'ms'); if (!pg) return;
  const o = (it.odds && it.odds.american) || {}, vo = +o.open, ol = it.open && it.open.target ? +it.open.target.value : null;
  const S = ((px[aid] = px[aid] || {})[key] = px[aid][key] || {});
  if (kind === 'tot'){ const k = aid + key, first = !seen[k]; seen[k] = 1; S.line = pg.line; S.openLine = ol; if (first){ S.o = pg.am; S.oOpen = isFinite(vo) ? vo : null; } else { S.u = pg.am; S.uOpen = isFinite(vo) ? vo : null; } }
  else if (kind === 'ms' && pg.am != null) (S.ms = S.ms || []).push({ line: pg.line - 0.5, o: pg.am, oOpen: isFinite(vo) ? vo : null, openLine: ol != null ? ol - 0.5 : null });
  else if (kind === 'yes' && pg.am != null){ S.line = S.line != null ? S.line : null; (S.ms = S.ms || []).push({ line: 0.5, o: pg.am, oOpen: isFinite(vo) ? vo : null, openLine: 0.5 }); }
};
if (typeof module !== 'undefined') module.exports = ENG;

/* The prop itself, from a pick's text: "UNDER 0.5 assists", "Anytime goal", "1+ point". */
/* A prop's type is its side and stat, whatever the line: "Under assists",
   "Over points". "1+ hit" is an over (of 0.5). */
ENG.propType = function(desc){
  const d = String(desc || '').split('\u2192')[0].replace(/\([^)]*\)/g, ' ');
  let m = d.match(/\b(OVER|UNDER)\s+(?:[\d.]+\s+)?([A-Za-z]+(?:\s+(?:yds|yards|tds))?)\b/i);
  if (m) return m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase() + ' ' + m[2].toLowerCase();
  m = d.match(/\b1\+\s*([A-Za-z]+)/);
  if (m) { const w = /^[A-Z]{2,}$/.test(m[1]) ? m[1] : m[1].toLowerCase(); return 'Over ' + (/s$/.test(w) ? w : w + 's'); }
  m = d.match(/anytime goal/i);
  return m ? 'Anytime goal' : '';
};
/* A stored record ({type: {hit, n}}, older ones keyed per line) for one type. */
ENG.typeRecOf = function(P, t){
  if (!P || !t) return null; let hit = 0, n = 0;
  for (const k in P){ if (ENG.propType(k) !== t || !P[k]) continue; hit += P[k].hit || 0; n += P[k].n || 0; }
  return n ? { pct: Math.round(100 * hit / n), n: n } : null;
};
/* Sort key so the same stat sits together, overs and unders of a line side by
   side: [stat, line, side]. "Under 0.5 threes" -> ['threes', 0.5, 1]. */
ENG.propSortKey = function(t){
  const m = String(t || '').match(/^(Over|Under)\s+(?:([\d.]+)\s+)?(.+)$/i);
  if (m) return [m[3].toLowerCase(), m[2] ? +m[2] : 0, /^under/i.test(m[1]) ? 1 : 0];
  return [String(t || '').toLowerCase().replace(/^(anytime|1\+)\s+/, ''), -1, 0];
};
/* Groups ordered: stats by their strongest pick, then line, then Over/Under. */
ENG.orderGroups = function(groups, score){
  const best = {};
  groups.forEach(g => { const k = ENG.propSortKey(g.t)[0]; best[k] = Math.max(best[k] == null ? -1e9 : best[k], score(g)); });
  return groups.sort((a, b) => { const A = ENG.propSortKey(a.t), B = ENG.propSortKey(b.t);
    return (best[B[0]] - best[A[0]]) || (A[0] < B[0] ? -1 : A[0] > B[0] ? 1 : 0) || (A[1] - B[1]) || (A[2] - B[2]); });
};
/* Record per prop type (side + stat) for any graded units pred() keeps:
   { "Under assists": { hit, n } } — the card groups' records. */
ENG.typeRecord = function(units, pred){
  const out = {};
  for (const u of units){ if (u.hit == null || !pred(u)) continue;
    const k = ENG.propType(u.desc); if (!k) continue; const a = out[k] = out[k] || { hit: 0, n: 0 }; a.n++; if (u.hit) a.hit++; }
  return out;
};
/* A prop card's rows grouped by prop type (side + stat: "Under assists"), each
   group with its own record, 5 rows then "+N more" — the same in every app.
   o: rows, ptype(row) -> type, typeRec(type) -> {pct,n}|null, rowHtml(row, grey),
   below(row) -> under the bet line, accent, esc, empty. A type with its own
   record (20+) under the target is grayed: the same rule as the props panel. */
ENG.groupedRows = function(o){
  const groups = [], by = {};
  o.rows.forEach(r => { const t = o.ptype(r) || 'Other'; if (!by[t]){ by[t] = { t, rows: [] }; groups.push(by[t]); } by[t].rows.push(r); });
  ENG.orderGroups(groups, g => Math.max.apply(null, g.rows.map(r => r.grade)));
  if (!groups.length) return '<div style="font-size:.7rem;opacity:.45;padding:3px 0">' + (o.empty || 'Nothing today') + '</div>';
  return groups.map(g => {
    const tr = o.typeRec ? o.typeRec(g.t) : null, real = tr && tr.n >= 20, ok = !(real && tr.pct < ENG.TARGET);
    const head = '<div style="display:flex;justify-content:space-between;align-items:baseline;font-size:.7rem;font-weight:800;margin:8px 0 1px"><span>' + o.esc(g.t) + '</span>' +
      (real ? '<span style="color:' + (tr.pct >= ENG.TARGET ? 'var(--green,#3fd97a)' : 'rgba(255,255,255,.45)') + '">' + tr.pct + '% \u00b7 ' + tr.n + '</span>' : '') + '</div>';
    const body = g.rows.map((r, i) => (i === 5 ? '<details class="grpmore"><summary style="list-style:none;cursor:pointer;padding:5px 2px;border-top:1px solid rgba(255,255,255,.07);font-size:.68rem;font-weight:700;color:' + (o.accent || '#ff5d5d') + '">+' + (g.rows.length - 5) + ' more \u25be</summary>' : '') +
      o.rowHtml(r, !ok || o.below(r))).join('') + (g.rows.length > 5 ? '</details>' : '');
    return head + body;
  }).join('');
};
/* Learned-prop record split by prop type, at the props bar: { type: {hit, n} }. */
ENG.propRecord = function(units, th){
  const out = {};
  for (const u of units){ if (u.cat !== 'lrnSafe' || u.hit == null || !(u.metric >= th)) continue;
    const k = ENG.propType(u.desc); if (!k) continue; const a = out[k] = out[k] || { hit: 0, n: 0 }; a.n++;
    if (u.px != null && isFinite(+u.px)){ a.pn = (a.pn || 0) + 1; a.won = (a.won || 0) + (u.hit ? ENG.pay(+u.px) : -1); }
    if (u.hit){ a.hit++; if (u.px != null && isFinite(+u.px)){ a.pwn = (a.pwn || 0) + 1; a.dw = (a.dw || 0) + 1 + ENG.pay(+u.px); } } }
  // what the winning picks of each type paid on average (20+ priced winners), and
  // profit per $100 once (nearly) every graded pick of the type carries its price
  for (const k in out){ const a = out[k];
    if (a.pwn >= 20) a.pxWin = ENG.avgLine(a.dw, a.pwn); else delete a.pwn;
    if (a.pn >= 20 && a.pn >= 0.9 * a.n) a.per100 = Math.round(1000 * a.won / a.pn) / 10;
    delete a.dw; delete a.won; delete a.pn; }
  return out;
};
