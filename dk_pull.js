#!/usr/bin/env node
/* Jaren's Bets — scheduled DK pulls (GitHub Actions)
   Loads each app with ?cron=dk. Every page reads the Board's settings doc
   (app_settings/dk_auto) and pulls ONLY if its toggle is on and one of its
   games has reached its buy time: Diamond IQ buys 10-60 minutes before first
   pitch; Gridline buys its whole Sunday slate on the 9:05 AM PT run and keeps
   the 10-45 window on other days; NBA and NHL buy 10-45 before their start.
   Each game is bought
   once. A tick with no game in any window reports "skipped", not failure, and
   spends no API quota. */

const { chromium } = require('playwright');
const { relayEspn } = require('./espn_relay');

const BASE = 'https://jeells96.github.io/Jarens-Bets/';
const APPS = [
  { name: 'Diamond IQ Premium (MLB props)', file: 'premium.html', timeoutMin: 8 },
  // Gridline, The Key and Icing are bought by the Cloudflare worker now
  // (jarens-push, every five minutes, from the shared odds budget): GitHub ran
  // this job too rarely to catch their 10–45 minute windows. Running them here
  // as well would only risk paying twice.
];

(async () => {
  const browser = await chromium.launch();
  let failures = 0;

  for (const app of APPS) {
    const url = BASE + app.file + '?cron=dk';
    const t0 = Date.now();
    console.log('\n=== ' + app.name + ' (DK pull) ===\n    ' + url);
    const context = await browser.newContext();
    const espn = await relayEspn(context); // ESPN refuses GitHub's servers; Cloudflare relays it
    const page = await context.newPage();
    page.on('console', (msg) => {
      const t = msg.text();
      if (/error|warn|fail|dk|odds|quota|firebase|pull|props|skip/i.test(t)) console.log('    [page] ' + t.slice(0, 220));
    });
    page.on('pageerror', (err) => console.log('    [pageerror] ' + String(err).slice(0, 200)));

    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90_000 });
      const deadline = Date.now() + app.timeoutMin * 60_000;
      let lastStatus = '';
      while (Date.now() < deadline) {
        const done = await page.evaluate(() => window.__cronDone === true).catch(() => false);
        const status = await page.evaluate(() => String(window.__cronStatus || '')).catch(() => '');
        if (status && status !== lastStatus) { console.log('    ' + status); lastStatus = status; }
        if (done) break;
        await new Promise((r) => setTimeout(r, 3000));
      }
      const done = await page.evaluate(() => window.__cronDone === true).catch(() => false);
      const status = await page.evaluate(() => String(window.__cronStatus || '')).catch(() => '');
      const mins = ((Date.now() - t0) / 60000).toFixed(1);
      if (!done) { failures++; console.log('    TIMEOUT after ' + mins + ' min (last: ' + (status || 'none') + ')'); }
      else if (/ERROR/i.test(status)) { failures++; console.log('    FAILED in ' + mins + ' min: ' + status); }
      else { console.log('    OK in ' + mins + ' min: ' + status); }
    } catch (e) {
      failures++;
      console.log('    FAILED to load: ' + e.message);
    } finally {
      { const e = espn(); if (e.relayed || e.failed) console.log('    ESPN via Cloudflare: ' + e.relayed + ' request(s)' + (e.failed ? ', ' + e.failed + ' failed' : '')); }
      await context.close();
    }
  }

  await browser.close();
  console.log('\n' + (failures ? failures + ' app(s) failed — see log above' : 'DK pull sweep complete'));
  process.exit(failures ? 1 : 0);
})();
