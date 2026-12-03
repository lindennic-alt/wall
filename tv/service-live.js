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
  if (u.pathname === '/samsung') {
    // Test 2026-12-02: drive Samsung's own search through the TV's remote-control channel
    // (the one SmartThings uses). mode=search: open Search, put the title in, press search.
    // mode=link: ask the remote channel to open an app with a link to the title.
    ssLog = ['samsung ' + u.query.mode + ' "' + u.query.q + '" ' + new Date().toISOString()];
    samsung(u.query);
    return send(res, 200, { ok: true });
  }
  if (u.pathname === '/samsunglog') return send(res, 200, { ok: true, log: ssLog, token: ssToken });
  send(res, 404, { ok: false, error: 'unknown' });
});
server.on('error', function (e) { /* already running (EADDRINUSE) is fine */ });
server.listen(8083, '127.0.0.1');

/* ---------- Samsung remote-control channel (test, 2026-12-02) ---------- */
var ssLog = [], ssToken = '';
function b64(x) { return (Buffer.from ? Buffer.from(String(x), 'utf8') : new Buffer(String(x), 'utf8')).toString('base64'); }
function wsConnect(host, port, secure, path, onMsg, onOpen, onFail) {
  var crypto = require('crypto');
  var key = crypto.randomBytes(16).toString('base64');
  var lib = require(secure ? 'tls' : 'net');
  var opts = { host: host, port: port, rejectUnauthorized: false };
  var sock, buf = Buffer.alloc ? Buffer.alloc(0) : new Buffer(0), up = false, failed = false;
  function fail(m) { if (!failed) { failed = true; onFail(m); } }
  try { sock = secure ? lib.connect(opts) : lib.connect(port, host); } catch (e) { return fail(e.message); }
  sock.on(secure ? 'secureConnect' : 'connect', function () {
    sock.write('GET ' + path + ' HTTP/1.1\r\nHost: ' + host + ':' + port + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\n\r\n');
  });
  sock.on('error', function (e) { fail(e.code || e.message); });
  sock.on('close', function () { if (!up) fail('closed'); else ssLog.push('channel closed'); });
  sock.on('data', function (d) {
    buf = Buffer.concat([buf, d]);
    if (!up) {
      var i = buf.toString('binary').indexOf('\r\n\r\n'); if (i < 0) return;
      var head = buf.slice(0, i).toString();
      if (!/ 101 /.test(head.split('\r\n')[0])) return fail('handshake: ' + head.split('\r\n')[0]);
      up = true; buf = buf.slice(i + 4); onOpen(sendText);
    }
    while (buf.length >= 2) {
      var len = buf[1] & 127, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = buf.readUInt32BE(6); off = 10; }
      if (buf.length < off + len) return;
      var op = buf[0] & 15, payload = buf.slice(off, off + len); buf = buf.slice(off + len);
      if (op === 1) onMsg(payload.toString('utf8'));
    }
  });
  function sendText(str) {
    var data = Buffer.from ? Buffer.from(str, 'utf8') : new Buffer(str, 'utf8'), n = data.length;
    var head = n < 126 ? [0x81, 0x80 | n] : [0x81, 0x80 | 126, n >> 8, n & 255];
    var mask = crypto.randomBytes(4), out = Buffer.concat([Buffer.from ? Buffer.from(head) : new Buffer(head), mask, Buffer.alloc ? Buffer.alloc(n) : new Buffer(n)]);
    for (var j = 0; j < n; j++) out[head.length + 4 + j] = data[j] ^ mask[j % 4];
    sock.write(out);
  }
}
function samsung(q) {
  var tok = q.token || ssToken;
  var path = '/api/v2/channels/samsung.remote.control?name=' + encodeURIComponent(b64('Hub TV')) + (tok ? '&token=' + encodeURIComponent(tok) : '');
  // v2 (2026-12-02): 127.0.0.1 opened but the TV never granted access (timeOut). Try the TV's own
  // network address first, so the TV sees it like a phone on the Wi-Fi.
  var ips = [];
  try {
    var ni = require('os').networkInterfaces();
    Object.keys(ni).forEach(function (n) { ni[n].forEach(function (a) { if (a.family === 'IPv4' && !a.internal) ips.push(a.address); }); });
  } catch (e) { ssLog.push('no network list: ' + e.message); }
  ssLog.push('TV addresses: ' + (ips.join(', ') || 'none found'));
  var tries = [];
  ips.forEach(function (ip) { tries.push([ip, 8002, true], [ip, 8001, false]); });
  tries.push(['127.0.0.1', 8002, true]);
  (function attempt(k) {
    if (k >= tries.length) return ssLog.push('could not open the remote channel');
    var done = false, sent = false, send;
    wsConnect(tries[k][0], tries[k][1], tries[k][2], path, function (msg) {
      var m = {}; try { m = JSON.parse(msg); } catch (e) {}
      ssLog.push('event ' + (m.event || '?') + (m.event === 'ms.channel.connect' ? '' : ': ' + msg.slice(0, 160)));
      if (m.event === 'ms.channel.timeOut' && !done) { attempt(k + 1); return; }
      if (m.event === 'ms.channel.unauthorized') ssLog.push('TV said no (press Allow on the TV pop-up, then try again)');
      if (m.event === 'ms.channel.connect') {
        if (m.data && m.data.token) ssToken = String(m.data.token);
        go();
      }
      if (m.event === 'ms.remote.imeStart' && q.mode === 'search' && !sent) typeIt();
    }, function (s) { send = s; ssLog.push('remote channel open on ' + tries[k][0] + ':' + tries[k][1] + ' (waiting for the TV to allow it)'); },
    function (why) { ssLog.push(tries[k][0] + ':' + tries[k][1] + ': ' + why); if (!done) attempt(k + 1); });
    function key(code) { send(JSON.stringify({ method: 'ms.remote.control', params: { Cmd: 'Click', DataOfCmd: code, Option: 'false', TypeOfRemote: 'SendRemoteKey' } })); ssLog.push('key ' + code); }
    function typeIt() {
      sent = true;
      send(JSON.stringify({ method: 'ms.remote.control', params: { Cmd: b64(q.q), DataOfCmd: 'base64', TypeOfRemote: 'SendInputString' } }));
      send(JSON.stringify({ method: 'ms.remote.control', params: { TypeOfRemote: 'SendInputEnd' } }));
      ssLog.push('typed "' + q.q + '"');
      setTimeout(function () { key('KEY_ENTER'); }, 800);
    }
    function go() {
      done = true;
      if (q.mode === 'link') {
        send(JSON.stringify({ method: 'ms.channel.emit', params: { event: 'ed.apps.launch', to: 'host',
          data: { appId: q.app, action_type: 'DEEP_LINK', metaTag: q.link } } }));
        ssLog.push('asked to open ' + q.app + ' with ' + q.link);
        return;
      }
      try { tizen.application.launch(q.search || 'com.samsung.tv.coba.home', function () { ssLog.push('opened Samsung search'); },
        function (e) { ssLog.push('open search failed: ' + e.message); }); } catch (e) { ssLog.push('open search error: ' + e.message); }
      // If no text box pops up by itself, press OK on the search field, then type anyway.
      setTimeout(function () { if (!sent) key('KEY_ENTER'); }, 4000);
      setTimeout(function () { if (!sent) { ssLog.push('no text box event; typing anyway'); typeIt(); } }, 7000);
    }
  })(0);
}
