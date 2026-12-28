/* ESPN through Cloudflare, for the GitHub Actions crons.
   ESPN refuses GitHub's servers, so every app's ESPN calls failed there: no
   NBA, NHL or NFL grading since the summer, though each run said "success".
   This sends a page's ESPN requests through the shared Cloudflare worker
   (which ESPN serves) and hands the page ESPN's real answer, untouched. The
   apps themselves change nothing — in a browser they still call ESPN direct. */
const RELAY = 'https://jarens-push.jarens-contests.workers.dev/espn?u=';

/* ESPN's odds host (sports.core.api — DraftKings' lines) refuses Cloudflare's
   network instead, so it is tried straight from this machine first; the
   relay is the fallback. A 404 there is a real answer (no lines posted). */
const DIRECT_FIRST = /^https:\/\/sports\.core\.api\.espn\.com\//i;

async function relayEspn(context, log) {
  let n = 0, bad = 0, direct = 0, directDown = false;   // some runners can't reach it at all: stop trying after one miss
  await context.route(/^https:\/\/([a-z0-9-]+\.)*espn\.com\//i, async (route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.continue();
    if (DIRECT_FIRST.test(req.url()) && !directDown) {
      try {
        const d = await fetch(req.url(), { signal: AbortSignal.timeout(6_000), headers: { Accept: 'application/json' } });
        if (d.ok || d.status === 404) {
          const body = Buffer.from(await d.arrayBuffer());
          direct++;
          return await route.fulfill({ status: d.status, headers: { 'content-type': d.headers.get('content-type') || 'application/json', 'access-control-allow-origin': '*' }, body });
        }
        directDown = true;
      } catch (e) { directDown = true; }
    }
    try {
      // site.web.api refuses Cloudflare too; site.api serves the same API
      const via = req.url().replace(/^https:\/\/site\.web\.api\.espn\.com\//i, 'https://site.api.espn.com/');
      const r = await fetch(RELAY + encodeURIComponent(via), { signal: AbortSignal.timeout(25_000) });
      const body = Buffer.from(await r.arrayBuffer());
      n++; if (!r.ok) bad++;
      await route.fulfill({
        status: r.status,
        headers: { 'content-type': r.headers.get('content-type') || 'application/json', 'access-control-allow-origin': '*' },
        body,
      });
    } catch (e) {
      bad++;
      await route.abort('failed').catch(() => {});
    }
  });
  return () => ({ relayed: n, failed: bad, direct });
}

module.exports = { relayEspn };
