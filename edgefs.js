/* edgefs.js — shared docs through the Cloudflare worker.
   Phones ask the worker (jarens-push /jb/fs) for the docs they need; it reads
   each one from Firestore at most once a minute per Cloudflare location and
   serves everyone the same copy. Reads made in the same moment travel in ONE
   request, so a screen waits on one round trip instead of several.

   EdgeFS.get(projectId, path) resolves to the raw Firestore doc, null when the
   doc doesn't exist, or undefined when the caller should read Firestore itself:
   grading/lab runs (they need the live copy), docs this phone just wrote, docs
   outside the worker's list, or the worker failing or slow. */
(function(){
  var ENDPOINT = 'https://jarens-push.jarens-contests.workers.dev/jb/fs';
  var RUN = /[?&](cron|lab)=/.test(location.search);
  var ALIAS = { 'nflbets-45561': 'n', 'mlb-bets-d196c': 'a' };
  var FRESH_AFTER_WRITE = 120000;
  var dirty = {}, queue = null, down = 0;
  function flush(){
    var batch = queue; queue = null;
    var keys = Object.keys(batch);
    for (var i = 0; i < keys.length; i += 24) (function(chunk){
      var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = setTimeout(function(){ if (ctl) ctl.abort(); }, 5000);
      var answer = function(j){
        clearTimeout(timer);
        chunk.forEach(function(k){
          var v = j && j.docs && Object.prototype.hasOwnProperty.call(j.docs, k) ? j.docs[k] : { err: 0 };
          batch[k].forEach(function(f){ f(v); });
        });
      };
      fetch(ENDPOINT + '?d=' + encodeURIComponent(chunk.join('|')), { cache: 'no-store', signal: ctl ? ctl.signal : undefined })
        .then(function(r){ if (!r.ok) throw new Error('edge ' + r.status); return r.json(); })
        .then(answer)
        .catch(function(){ down = Date.now(); answer(null); });   // fall back to direct reads for a minute
    })(keys.slice(i, i + 24));
  }
  window.EdgeFS = {
    get: function(projectId, path){
      if (RUN) return Promise.resolve(undefined);
      var a = ALIAS[projectId];
      if (!a || Date.now() - down < 60000) return Promise.resolve(undefined);
      if (a === 'a' && !/^(fable_hits|fable_settings)\//.test(path)) return Promise.resolve(undefined);
      var d = dirty[projectId + '/' + path];
      if (d && Date.now() - d < FRESH_AFTER_WRITE) return Promise.resolve(undefined);
      var k = a + ':' + path;
      return new Promise(function(res){
        if (!queue){ queue = {}; setTimeout(flush, 0); }
        (queue[k] = queue[k] || []).push(function(v){ res(v && v.err != null ? undefined : v); });
      });
    },
    // after a write, this phone reads that doc directly for a couple of minutes
    wrote: function(projectId, path){ dirty[projectId + '/' + path] = Date.now(); }
  };
})();
