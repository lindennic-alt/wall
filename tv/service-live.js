// Hub TV helper (TizenBrew service, 2026-12-02). TizenBrew runs this in its Node service,
// which has the TV's app controls (tizen.application). The Hub TV page asks it, over
// http://127.0.0.1:8083, to list installed apps or open one. Listens on the TV only.
var http = require('http');
var url = require('url');
var apps = null;

function list(cb) {
  if (apps) return cb(null, apps);
  try {
    tizen.application.getAppsInfo(function (a) { apps = a; cb(null, a); }, function (e) { cb(e); });
  } catch (e) { cb(e); }
}

function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(obj));
}

var server = http.createServer(function (req, res) {
  var u = url.parse(req.url, true);
  if (u.pathname === '/ping') return send(res, 200, { ok: true, tizen: typeof tizen !== 'undefined' });
  if (u.pathname === '/apps') {
    return list(function (err, a) {
      if (err) return send(res, 500, { ok: false, error: String(err && err.message || err) });
      send(res, 200, { ok: true, apps: a.map(function (x) { return { id: x.id, name: x.name, show: x.show }; }) });
    });
  }
  if (u.pathname === '/launch') {
    return list(function (err, a) {
      if (err) return send(res, 500, { ok: false, error: String(err && err.message || err) });
      var re;
      try { re = new RegExp(u.query.match || '^$', 'i'); } catch (e) { return send(res, 400, { ok: false, error: 'bad match' }); }
      // v2: try every match (an app can have several entries, e.g. a background part), real apps first.
      var hits = u.query.id ? a.filter(function (x) { return x.id === u.query.id; })
                            : a.filter(function (x) { return re.test(x.name || '') || re.test(x.id || ''); });
      hits.sort(function (x, y) { return (x.show === false) - (y.show === false); });
      if (!hits.length) return send(res, 404, { ok: false, error: 'not installed' });
      var errors = [];
      (function next(i) {
        if (i >= hits.length) return send(res, 500, { ok: false, error: errors.join('; ') });
        var h = hits[i];
        try {
          tizen.application.launch(h.id, function () { send(res, 200, { ok: true, id: h.id, name: h.name }); },
            function (e) { errors.push(h.id + ': ' + e.message); next(i + 1); });
        } catch (e) { errors.push(h.id + ': ' + e.message); next(i + 1); }
      })(0);
    });
  }
  if (u.pathname === '/appctl') {
    // v3 (2026-12-02): launch an app with an app control (deep link). id = app id; op, uri, mime optional;
    // data = JSON object {key: string or [strings]}. Used to try opening a Plex title directly.
    try {
      var data = [];
      var obj = u.query.data ? JSON.parse(u.query.data) : {};
      Object.keys(obj).forEach(function (k) {
        data.push(new tizen.ApplicationControlData(k, [].concat(obj[k]).map(String)));
      });
      var ctl = new tizen.ApplicationControl(u.query.op || 'http://tizen.org/appcontrol/operation/default',
                                             u.query.uri || null, u.query.mime || null, null, data);
      tizen.application.launchAppControl(ctl, u.query.id || null,
        function () { send(res, 200, { ok: true, id: u.query.id }); },
        function (e) { send(res, 500, { ok: false, error: (u.query.id || '') + ': ' + e.name + ' ' + e.message }); });
    } catch (e) { send(res, 500, { ok: false, error: 'appctl: ' + (e && e.message || e) }); }
    return;
  }
  if (u.pathname === '/plexgo') {
    // v4 (2026-12-02): the app-control deep link is ignored by Plex. Try Plex's remote-control
    // ("companion") port instead: launch Plex, then ask it on 127.0.0.1:32500 to show the title's page.
    plexlog = ['plexgo ' + new Date().toISOString() + ' key=' + u.query.key];
    try {
      tizen.application.launch(u.query.id, function () { plexlog.push('launched ' + u.query.id); },
        function (e) { plexlog.push('launch failed: ' + e.message); });
    } catch (e) { plexlog.push('launch error: ' + e.message); }
    companion(u.query.key, 0);
    return send(res, 200, { ok: true });
  }
  if (u.pathname === '/plexlog') return send(res, 200, { ok: true, log: plexlog });
  send(res, 404, { ok: false, error: 'unknown' });
});

var plexlog = [];
var cmd = 1;
var PH = { 'X-Plex-Client-Identifier': 'hub-tv-helper', 'X-Plex-Product': 'Hub TV', 'X-Plex-Device-Name': 'Hub TV', 'Accept': 'application/json' };
function get(path, cb) {
  var r = http.get({ host: '127.0.0.1', port: 32500, path: path, headers: PH, timeout: 3000 }, function (res) {
    var b = ''; res.on('data', function (c) { b += c; }); res.on('end', function () { cb(null, res.statusCode, b); });
  });
  r.on('timeout', function () { r.abort(); });
  r.on('error', function (e) { cb(e); });
}
function companion(key, tries) {
  // Poll every 3 s for ~30 s while Plex starts.
  setTimeout(function () {
    get('/resources', function (err, code, body) {
      if (err || code !== 200) {
        if (tries < 10) return companion(key, tries + 1);
        plexlog.push('no remote-control port on 32500 (' + (err ? err.code || err.message : code) + ')');
        return;
      }
      plexlog.push('32500 /resources ' + code + ': ' + body.slice(0, 300));
      var m = /machineIdentifier="([^"]+)"/.exec(body) || /"machineIdentifier":"([^"]+)"/.exec(body);
      if (m) PH['X-Plex-Target-Client-Identifier'] = m[1];
      var q = '?key=' + encodeURIComponent('/library/metadata/' + key) + '&providerIdentifier=tv.plex.provider.discover' +
              '&protocol=https&address=discover.provider.plex.tv&port=443&type=video&commandID=' + (cmd++);
      get('/player/mirror/details' + q, function (e2, c2, b2) {
        plexlog.push('mirror/details: ' + (e2 ? e2.message : c2 + ' ' + b2.slice(0, 200)));
      });
    });
  }, tries ? 3000 : 6000);
}
server.on('error', function (e) { /* already running (EADDRINUSE) is fine */ });
server.listen(8083, '127.0.0.1');
