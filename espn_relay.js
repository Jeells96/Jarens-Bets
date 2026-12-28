/* ESPN through Cloudflare, for the GitHub Actions crons.
   ESPN refuses GitHub's servers, so every app's ESPN calls failed there: no
   NBA, NHL or NFL grading since the summer, though each run said "success".
   This sends a page's ESPN requests through the shared Cloudflare worker
   (which ESPN serves) and hands the page ESPN's real answer, untouched. The
   apps themselves change nothing — in a browser they still call ESPN direct. */
const RELAY = 'https://jarens-push.jarens-contests.workers.dev/espn?u=';

async function relayEspn(context, log) {
  let n = 0, bad = 0;
  await context.route(/^https:\/\/([a-z0-9-]+\.)*espn\.com\//i, async (route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.continue();
    try {
      const r = await fetch(RELAY + encodeURIComponent(req.url()), { signal: AbortSignal.timeout(25_000) });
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
  return () => ({ relayed: n, failed: bad });
}

module.exports = { relayEspn };
