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
      send(res, 200, { ok: true, apps: a.map(function (x) { return { id: x.id, name: x.name }; }) });
    });
  }
  if (u.pathname === '/launch') {
    return list(function (err, a) {
      if (err) return send(res, 500, { ok: false, error: String(err && err.message || err) });
      var re;
      try { re = new RegExp(u.query.match || '^$', 'i'); } catch (e) { return send(res, 400, { ok: false, error: 'bad match' }); }
      var hit = u.query.id ? a.filter(function (x) { return x.id === u.query.id; })[0] : a.filter(function (x) { return re.test(x.name || ''); })[0];
      if (!hit) return send(res, 404, { ok: false, error: 'not installed' });
      try {
        tizen.application.launch(hit.id, function () { send(res, 200, { ok: true, id: hit.id, name: hit.name }); },
          function (e) { send(res, 500, { ok: false, error: e.message, id: hit.id }); });
      } catch (e) { send(res, 500, { ok: false, error: e.message, id: hit.id }); }
    });
  }
  send(res, 404, { ok: false, error: 'unknown' });
});
server.on('error', function (e) { /* already running (EADDRINUSE) is fine */ });
server.listen(8083, '127.0.0.1');
