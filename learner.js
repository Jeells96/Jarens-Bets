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
ENG.sectionHtml = function(o){
  const A = o.accent || '#b48cff', esc = o.esc || (s => String(s == null ? '' : s));
  const C = 'font-size:.76rem;font-weight:800;letter-spacing:.08em;color:' + A;
  const L = o.L, panelOpen = !!o.open.panel;
  /* Collapsed by default: one line with both records; tap for the picks. */
  const short = k => { const r = o.rec(k); return r ? '<b style="color:var(--text,#fff)">' + r.pct + '%</b>' + (r.px != null ? ' ' + ENG.lineTxt(r.px) : '') : '\u2014'; };
  let h = '<div class="card" style="border-color:' + A + '44;padding-top:9px;padding-bottom:9px"><div class="lrnhead" data-k="panel" style="cursor:pointer;display:flex;justify-content:space-between;align-items:baseline;gap:8px">' +
    '<span style="' + C + '">LEARNED PICKS <span class="muted" style="font-size:.66rem">' + (panelOpen ? '\u25b4' : '\u25be') + '</span></span>' +
    (L && L.models ? '<span class="small muted">Safest ' + short('lrnSafe') + ' \u00b7 Value ' + short('lrnValue') + '</span>' : '') + '</div>';
  if (!panelOpen) return h + '</div>';
  if (!L || !L.models || !Object.keys(L.models).length)
    return h + '<div class="small muted" style="margin-top:4px">' + (o.loadingModel ? 'Loading the learned model\u2026' : 'The learner trains in the nightly grading run \u2014 nothing learned yet.') + '</div></div>';
  h += '<div style="height:8px"></div>';
  const rec = k => {
    const r = o.rec(k);
    if (!r) return '<span class="small muted">no graded picks at this line yet</span>';
    // hit rate in green when the record made money at the prices it was bet at
    const col = r.per100 == null ? 'inherit' : r.per100 >= 0 ? 'var(--green,#39d98a)' : '#ff5d73';
    return '<span class="small">hit <b style="color:' + col + '">' + r.pct + '%</b> (' + r.hit + '/' + r.n + ')' + (r.px != null ? ' \u00b7 avg <b>' + ENG.lineTxt(r.px) + '</b>' : '') + '</span>';
  };
  const block = (kind, cat, title, what, grade) => {
    const th = o.th[kind], open = !!o.open[kind], rows = (o.lists[kind] || []).slice().sort((a, b) => grade(b) - grade(a));
    const above = rows.filter(c => grade(c) >= th), show = open ? rows.slice(0, 25) : above;
    let b = '<div style="flex:1;min-width:240px;border:1px solid rgba(255,255,255,.1);border-radius:10px;padding:8px 10px">' +
      '<div class="lrnhead" data-k="' + kind + '" style="cursor:pointer"><div style="font-weight:800;font-size:.8rem">' + title + ' <span class="muted" style="font-size:.66rem">' + (open ? '\u25b4' : '\u25be') + '</span></div>' +
      '<div class="small muted" style="margin:1px 0 4px">' + what + ' \u00b7 bet line <b style="color:var(--text,#fff)">' + th + '+</b></div>' + rec(cat) + '</div>';
    if (!o.live) b += '<div class="small muted" style="padding-top:6px">Picks are made before the game \u2014 past games count in the record above.</div>';
    else if (!rows.length) b += '<div class="small muted" style="padding-top:6px">' + (o.loading ? 'Loading DraftKings lines\u2026' : 'No priced lines posted yet.') + '</div>';
    else {
      if (!show.length) b += '<div class="small muted" style="padding-top:6px">Nothing clears the bet line \u2014 tap to see the closest.</div>';
      let drawn = false;
      b += show.map(c => {
        const q = grade(c) >= th; let pre = '';
        if (!q && !drawn && open){ drawn = true; pre = '<div style="border-top:2px dashed ' + A + ';margin:6px 0 2px"></div>'; }
        return pre + '<div style="display:flex;gap:8px;align-items:baseline;border-top:1px solid rgba(255,255,255,.06);padding:5px 0;font-size:.74rem' + (q ? '' : ';opacity:.5') + '">' +
          '<b style="color:' + A + ';min-width:30px">' + grade(c) + '</b><span style="flex:1">' + esc(c.r.name) + ' \u2014 <b>' + esc(o.pickText(c)) + '</b>' +
          '<span class="muted"> \u00b7 ' + esc(c.r.gm) + ' \u00b7 DK ' + (c.price > 0 ? '+' : '') + c.price + ' \u00b7 learned ' + Math.round(100 * c.ch) + '% vs needs ' + Math.round(100 * c.be) + '%</span></span></div>';
      }).join('');
    }
    return b + '</div>';
  };
  h += '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
    block('safe', 'lrnSafe', 'Safest', 'highest learned chance; grade = that chance', c => Math.round(100 * c.ch)) +
    block('value', 'lrnValue', 'Value', 'learned chance beats DK\u2019s price; grade = points above it', c => Math.round(100 * c.edge)) + '</div>';
  const F = L.factors || [];
  h += '<div class="lrnhead" data-k="why" style="cursor:pointer;margin-top:9px;font-weight:800;font-size:.76rem">What wins? ' + (o.open.why ? '\u25b4' : '\u25be') + '</div>';
  if (o.open.why){
    const used = Object.keys(L.models).map(k => '<b style="color:var(--text,#fff)">' + esc((o.kindWords || {})[k] || k) + '</b>: ' + L.models[k].feats.map(f => esc(o.words[f] || f)).join(', ')).join(' \u00b7 ');
    h += '<div class="small muted" style="margin:2px 0 6px">' + (o.intro ? o.intro + ' ' : '') + 'Retrained every night from ' + L.inst + ' graded DraftKings lines (' + L.from + ' \u2192 ' + L.to + '). Factors each model trusts right now \u2014 ' + used + '. Records are walk-forward: every pick was made by a model that had not seen that game.</div>';
    h += '<div class="small muted" style="margin:2px 0 4px">For every graded Safest pick: how often it won when each factor was high (top third) vs low (bottom third). \u2713 = a model uses it now; the rest did not improve predictions on held-out games.</div>' +
      F.map(r => { const d = r.hi - r.lo;
        return '<div style="display:flex;gap:8px;font-size:.72rem;border-top:1px solid rgba(255,255,255,.06);padding:4px 0"><span style="min-width:14px" title="' + esc((r.usedBy || []).map(k => (o.kindWords || {})[k] || k).join(', ')) + '">' + (r.used ? '\u2713' : '') + '</span><span style="flex:1">' + esc(r.word) + '</span>' +
          '<span style="white-space:nowrap"><b>' + r.hi + '%</b> high vs ' + r.lo + '% low <span style="color:' + (Math.abs(d) >= 8 ? A : 'var(--muted)') + '">(' + (d >= 0 ? '+' : '') + d + ')</span></span></div>'; }).join('');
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
  if (milestone && it.open && it.open.target && it.current && it.current.target && +it.open.target.value !== +it.current.target.value) after = true;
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
