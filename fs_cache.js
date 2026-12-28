/* fs_cache.js — Firestore read cache for the grading runs (GitHub Actions).
   The NFL/NBA/NHL project (nflbets-45561) is on the free plan: 50,000 reads a
   day. A grading run starts from an empty browser, so every run re-read the
   same stored history — box scores and DraftKings lines for days that will
   never change — hundreds of documents a run, a dozen runs a day per app.

   This answers those reads from a disk cache the workflow keeps between runs
   (actions/cache). Only write-once history is cached: these collections, and
   only days at least FRESH_DAYS old. Anything the run writes updates the
   cache; anything newer, or any other document, always goes to Firestore.
   A collection listing is rebuilt from Firestore once a day; in between it is
   the cache plus a direct read of each of the last few days. */
const fs = require('fs'), path = require('path');

const PROJECT = 'nflbets-45561';
const IMMUTABLE = new Set(['nba_recs', 'nba_dk', 'nba_dkprops', 'nhl_recs', 'nhl_dk', 'nhl_dkprops', 'nascar_recs']);
const FRESH_DAYS = 4;
const DIR = process.env.FS_CACHE_DIR || path.join(process.cwd(), '.fscache');
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const day = (t) => new Date(t).toISOString().slice(0, 10);

function settled(id){ return ISO.test(id) && id <= day(Date.now() - FRESH_DAYS * 86400000); }
function file(coll, id){ return path.join(DIR, coll, id + '.json'); }
function readDoc(coll, id){ try { return JSON.parse(fs.readFileSync(file(coll, id), 'utf8')); } catch (e){ return null; } }
function writeDoc(coll, id, doc){ try { fs.mkdirSync(path.join(DIR, coll), { recursive: true }); fs.writeFileSync(file(coll, id), JSON.stringify(doc)); } catch (e) {} }
function dropDoc(coll, id){ try { fs.unlinkSync(file(coll, id)); } catch (e) {} }
function cachedIds(coll){ try { return fs.readdirSync(path.join(DIR, coll)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)); } catch (e){ return []; } }
function listedOn(coll){ try { return fs.readFileSync(path.join(DIR, coll, '_listed'), 'utf8').trim(); } catch (e){ return ''; } }
function markListed(coll){ try { fs.mkdirSync(path.join(DIR, coll), { recursive: true }); fs.writeFileSync(path.join(DIR, coll, '_listed'), day(Date.now())); } catch (e) {} }

async function attachFsCache(context, log){
  const stats = { served: 0, fetched: 0, listsFromCache: 0, listsRebuilt: 0 };
  const base = 'https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents/';
  await context.route((u) => String(u).startsWith(base), async (route) => {
    const req = route.request(), url = new URL(req.url()), method = req.method();
    const rel = decodeURIComponent(url.pathname.split('/documents/')[1] || '');
    const seg = rel.split('/'), coll = seg[0], id = seg[1];
    if (!IMMUTABLE.has(coll) || seg.length > 2) return route.fallback();
    const key = url.searchParams.get('key');
    const json = (obj) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(obj) });
    try {
      if (seg.length === 1 && method === 'GET'){
        // a collection listing: the cache, rebuilt from Firestore once a day
        if (listedOn(coll) !== day(Date.now())){
          let tok = '', docs = [];
          for (let p = 0; p < 20; p++){
            const r = await fetch(base + coll + '?pageSize=300&key=' + key + (tok ? '&pageToken=' + tok : ''));
            if (!r.ok) return route.fulfill({ status: r.status, body: await r.text(), headers: { 'access-control-allow-origin': '*' } });
            const j = await r.json(); docs = docs.concat(j.documents || []); tok = j.nextPageToken || '';
            if (!tok) break;
          }
          const have = new Set();
          for (const d of docs){ const i = d.name.split('/').pop(); have.add(i); writeDoc(coll, i, d); }
          for (const i of cachedIds(coll)) if (!have.has(i)) dropDoc(coll, i);   // deleted upstream
          markListed(coll); stats.listsRebuilt++;
          return json({ documents: docs });
        }
        for (let n = 0; n < FRESH_DAYS + 1; n++){           // the recent days, read directly
          const i = day(Date.now() - n * 86400000);
          const r = await fetch(base + coll + '/' + i + '?key=' + key); stats.fetched++;
          if (r.ok) writeDoc(coll, i, await r.json()); else if (r.status === 404) dropDoc(coll, i);
        }
        stats.listsFromCache++;
        const docs = cachedIds(coll).sort().map((i) => readDoc(coll, i)).filter(Boolean);
        return json({ documents: docs });
      }
      if (seg.length === 2 && method === 'GET' && settled(id)){
        const c = readDoc(coll, id);
        if (c){ stats.served++; return json(c); }
        const r = await fetch(req.url()); stats.fetched++;
        const body = await r.text();
        if (r.ok) try { writeDoc(coll, id, JSON.parse(body)); } catch (e) {}
        return route.fulfill({ status: r.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body });
      }
      if (seg.length === 2 && (method === 'PATCH' || method === 'DELETE')){
        const r = await fetch(req.url(), { method, headers: { 'content-type': 'application/json' }, body: method === 'PATCH' ? req.postData() : undefined });
        const body = await r.text();
        if (r.ok){ if (method === 'DELETE') dropDoc(coll, id); else try { writeDoc(coll, id, JSON.parse(body)); } catch (e) {} }
        return route.fulfill({ status: r.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body });
      }
    } catch (e){ if (log) log('fs cache passthrough: ' + e.message); }
    return route.fallback();
  });
  return () => stats;
}
module.exports = { attachFsCache };
