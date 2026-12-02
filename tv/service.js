// Hub TV helper bootstrap (TizenBrew service, 2026-12-02). TizenBrew fetches this file
// through jsDelivr, whose servers can keep stale copies for days. So this file stays
// tiny and never changes: it downloads the real helper (tv/service-live.js) fresh from
// GitHub Pages each time TizenBrew starts it, and runs it here with the TV's APIs.
// Edit tv/service-live.js, not this file.
var https = require('https');
var LIVE = 'https://lindennic-alt.github.io/wall/tv/service-live.js?v=' + Date.now();
function run(code) {
  try { new Function('require', 'tizen', 'module', code)(require, typeof tizen !== 'undefined' ? tizen : undefined, { exports: {} }); }
  catch (e) { console.log('Hub TV helper failed: ' + e.message); }
}
https.get(LIVE, function (res) {
  var body = '';
  res.setEncoding('utf8');
  res.on('data', function (c) { body += c; });
  res.on('end', function () { if (res.statusCode === 200) run(body); else console.log('Hub TV helper: HTTP ' + res.statusCode); });
}).on('error', function (e) { console.log('Hub TV helper download failed: ' + e.message); });
