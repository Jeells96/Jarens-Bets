/* ═══ HOME SCREEN ONLY ════════════════════════════════════════════════════════
   Jaren's Bets runs only as an app saved to the Home Screen. That is what lets
   it receive notifications (iPhone only delivers web notifications to a
   Home-Screen app), and it means everyone sees the same live, server-kept data
   rather than a stale browser tab.

   Loaded synchronously as the FIRST thing in every page's <head>. In a normal
   browser tab it writes the install screen and then opens a hidden
   <plaintext> element: the parser treats the rest of the page as inert text,
   so not one of the app's own scripts runs — nothing loads, nothing signs in,
   nothing is written. There is no owner exemption.

   Allowed through:
     • the installed app itself (display-mode standalone / fullscreen /
       minimal-ui, or iOS navigator.standalone);
     • an app page framed inside the installed Board (same origin);
     • the automation that grades and pulls lines (?cron=…, ?lab=…), which
       runs headless on a server, never on a person's phone;
     • a browser driven by automation (navigator.webdriver), which is how the
       graders and the test harnesses load these pages. */
(function(){
  'use strict';
  function standaloneHere(w){
    try {
      if (w.navigator && w.navigator.standalone === true) return true;
      var mm = w.matchMedia;
      if (!mm) return false;
      return mm('(display-mode: standalone)').matches ||
             mm('(display-mode: fullscreen)').matches ||
             mm('(display-mode: minimal-ui)').matches;
    } catch (e){ return false; }
  }
  function framedByInstalledBoard(){
    try {
      if (window.top === window) return false;
      // reading top's location throws when the frame is cross-origin
      if (window.top.location.origin !== window.location.origin) return false;
      return standaloneHere(window.top);
    } catch (e){ return false; }
  }
  function automation(){
    try {
      var q = new URLSearchParams(window.location.search);
      if (q.has('cron') || q.has('lab')) return true;
    } catch (e) {}
    try { if (navigator.webdriver === true) return true; } catch (e) {}
    return false;
  }

  var allowed = standaloneHere(window) || framedByInstalledBoard() || automation();
  window.__homeScreen = { allowed: allowed, standalone: standaloneHere(window) };
  if (allowed) return;

  function plat(){
    var u = navigator.userAgent || '';
    if (/iPad|iPhone|iPod/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1)) return 'ios';
    if (/Android/.test(u)) return 'android';
    return 'desktop';
  }
  var P = plat();
  var STEPS = {
    ios: ['Tap the <b>Share</b> button &mdash; the square with an arrow pointing up. It&rsquo;s at the bottom of Safari, or top-right in Chrome.',
          'Scroll down and tap <b>Add to Home Screen</b>.',
          'Tap <b>Add</b>, top-right.',
          'Open <b>Jaren&rsquo;s Bets</b> from your Home Screen and sign in there.'],
    android: ['Tap the <b>&#8942;</b> menu, top-right of the browser.',
              'Tap <b>Add to Home screen</b> (some phones say <b>Install app</b>).',
              'Tap <b>Add</b> or <b>Install</b>.',
              'Open <b>Jaren&rsquo;s Bets</b> from your home screen and sign in there.'],
    desktop: ['In Chrome, Edge or Brave, click the <b>&#8853; Install</b> icon at the right end of the address bar.',
              'Click <b>Install</b>.',
              'No icon? Open the <b>&#8942;</b> menu &rarr; <b>Cast, save and share</b> &rarr; <b>Install page as app</b>.',
              'Open Jaren&rsquo;s Bets from its own window and sign in there. Safari on a Mac: <b>File &rarr; Add to Dock</b>.']
  };
  var steps = STEPS[P].map(function(s, i){
    return '<li><span class="hs-n">' + (i + 1) + '</span><span>' + s + '</span></li>';
  }).join('');

  // An app page opened directly still installs the whole site, starting at the Board.
  var head = '';
  if (!document.querySelector('link[rel="manifest"]')) head += '<link rel="manifest" href="./manifest.webmanifest">';
  if (!document.querySelector('link[rel="apple-touch-icon"]')) head += '<link rel="apple-touch-icon" href="./apple-touch-icon.png">';
  if (!document.querySelector('meta[name="apple-mobile-web-app-capable"]')) head += '<meta name="apple-mobile-web-app-capable" content="yes">';

  var css =
    'html,body{margin:0;background:#0b0d12;color:#ece9e1;font:16px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}' +
    '#hswall{max-width:440px;margin:0 auto;padding:max(28px,env(safe-area-inset-top)) 22px 40px}' +
    '#hswall .hs-ico{width:76px;height:76px;border-radius:18px;display:block;margin:6px 0 18px;box-shadow:0 6px 24px rgba(0,0,0,.5)}' +
    '#hswall h1{font-size:25px;line-height:1.15;margin:0 0 10px;letter-spacing:-.02em}' +
    '#hswall p{color:#a9a69d;margin:0 0 18px;font-size:15px}' +
    '#hswall ol{list-style:none;margin:0 0 18px;padding:0}' +
    '#hswall li{display:flex;gap:12px;align-items:flex-start;margin:0 0 13px;font-size:15px}' +
    '#hswall .hs-n{flex:0 0 26px;height:26px;border-radius:50%;background:#7fd99a;color:#08130b;font-weight:800;display:flex;align-items:center;justify-content:center;font-size:13.5px}' +
    '#hswall .hs-why{border-top:1px solid #23262e;padding-top:14px;font-size:13px;color:#8d8a82}' +
    '#hswall button{display:none;width:100%;margin:0 0 18px;padding:14px;border:0;border-radius:11px;background:#7fd99a;color:#08130b;font:inherit;font-weight:800;font-size:16px;cursor:pointer}';

  document.write(
    head + '<style>' + css + '</style></head><body>' +
    '<div id="hswall" role="main">' +
      '<img class="hs-ico" src="./apple-touch-icon.png" alt="">' +
      '<h1>Open Jaren&rsquo;s Bets from your Home Screen</h1>' +
      '<p>Jaren&rsquo;s Bets only runs as an app on your Home Screen. It takes about ten seconds, it&rsquo;s free, and it&rsquo;s not an App Store download.</p>' +
      '<button id="hs-install" type="button">Install Jaren&rsquo;s Bets</button>' +
      '<ol>' + steps + '</ol>' +
      '<div class="hs-why">Why? Notifications only reach a Home Screen app, so this is how you hear about new picks, DraftKings lines and results. ' +
      'You&rsquo;ll sign in again inside the app, because your phone keeps the app&rsquo;s sign-in separate from the browser&rsquo;s.</div>' +
    '</div>' +
    '<script>(function(){var d=null,b=document.getElementById("hs-install");' +
      'window.addEventListener("beforeinstallprompt",function(e){e.preventDefault();d=e;b.style.display="block";});' +
      'b.addEventListener("click",function(){if(!d)return;d.prompt();d.userChoice.then(function(r){b.textContent=r&&r.outcome==="accepted"?"Installed \\u2014 open it from your Home Screen":"Use the steps below";d=null;});});' +
      'window.addEventListener("appinstalled",function(){b.style.display="block";b.textContent="Installed \\u2014 open it from your Home Screen";});' +
    '})();<\/script>' +
    // Everything after this is the app, swallowed as inert, hidden text.
    '<plaintext style="display:none">'
  );
})();
