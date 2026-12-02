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
  if (u.pathname === '/probe') {
    // 2026-12-02: which installed apps say they handle a system "search for this word" request
    // (or opening a web link)? Read-only: nothing is launched.
    var tests = [
      ['search', new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/search', null, null, null,
        [new tizen.ApplicationControlData('http://tizen.org/appcontrol/data/keyword', ['Andor'])])],
      ['view web link', new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/view', 'https://www.disneyplus.com/series/andor/', null, null, [])],
      ['view (any)', new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/view', null, null, null, [])]
    ];
    var out = [];
    (function next(i) {
      if (i >= tests.length) return send(res, 200, { ok: true, probe: out });
      try {
        tizen.application.findAppControl(tests[i][1], function (infos) {
          out.push(tests[i][0] + ': ' + (infos.length ? infos.map(function (a) { return a.name + ' (' + a.id + ')'; }).join(', ') : 'none'));
          next(i + 1);
        }, function (e) { out.push(tests[i][0] + ': ' + e.name + ' ' + e.message); next(i + 1); });
      } catch (e) { out.push(tests[i][0] + ': error ' + e.message); next(i + 1); }
    })(0);
    return;
  }
  send(res, 404, { ok: false, error: 'unknown' });
});
server.on('error', function (e) { /* already running (EADDRINUSE) is fine */ });
server.listen(8083, '127.0.0.1');
