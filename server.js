'use strict';
// Servidor de alertas y acceso. Solo necesita Node 18+ y el paquete web-push.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const ORIGIN = process.env.ALLOWED_ORIGIN || 'https://sapopipon.github.io';
const DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const SYMS = (process.env.SYMBOLS || 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,DOGEUSDT,ADAUSDT,LINKUSDT').split(',');
fs.mkdirSync(DIR, { recursive: true });

const F = n => path.join(DIR, n);
const rd = (n, d) => { try { return JSON.parse(fs.readFileSync(F(n), 'utf8')); } catch (e) { return d; } };
const wr = (n, v) => { const t = F(n) + '.tmp'; fs.writeFileSync(t, JSON.stringify(v)); fs.renameSync(t, F(n)); };
const hash = (p, salt) => crypto.scryptSync(p, salt, 32).toString('hex');
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// ---- Administración de usuarios por línea de comandos (con el servidor encendido o apagado)
const [, , cmd, a1, a2] = process.argv;
if (cmd) {
  const us = rd('users.json', {});
  if (cmd === 'adduser' && a1 && a2) {
    const salt = crypto.randomBytes(16).toString('hex');
    us[a1] = { salt, hash: hash(a2, salt) }; wr('users.json', us); console.log('Usuario guardado:', a1);
  } else if (cmd === 'deluser' && a1) {
    delete us[a1]; wr('users.json', us); console.log('Acceso eliminado:', a1);
  } else if (cmd === 'users') {
    console.log(Object.keys(us).join('\n') || '(ninguno)');
  } else console.log('Uso: node server.js adduser <usuario> <clave> | deluser <usuario> | users');
  process.exit(0);
}

const webpush = require('web-push');
let cfg = rd('config.json', null);
if (!cfg) { cfg = { secret: crypto.randomBytes(32).toString('hex'), vapid: webpush.generateVAPIDKeys() }; wr('config.json', cfg); }
webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', cfg.vapid.publicKey, cfg.vapid.privateKey);

// users.json lo escribe solo la línea de comandos; state.json solo el servidor
let uCache = { t: 0, v: {} };
function users() {
  try { const m = fs.statSync(F('users.json')).mtimeMs; if (m !== uCache.t) uCache = { t: m, v: JSON.parse(fs.readFileSync(F('users.json'), 'utf8')) }; }
  catch (e) { uCache = { t: 0, v: {} }; }
  return uCache.v;
}
let st = rd('state.json', {});
const save = () => wr('state.json', st);
const U = u => st[u] || (st[u] = { alerts: [], move: { on: false, pct: 0.5, ref: {} }, data: {}, subs: [] });

// ---- Sesiones (token firmado; si borras al usuario, deja de valer al instante)
const b64 = s => Buffer.from(s).toString('base64url');
const sign = s => crypto.createHmac('sha256', cfg.secret).update(s).digest('base64url');
const mk = u => { const b = b64(JSON.stringify({ u, exp: Date.now() + 30 * 864e5 })); return b + '.' + sign(b); };
function who(req) {
  const [b, sg] = (req.headers.authorization || '').replace(/^Bearer /, '').split('.');
  if (!b || !sg) return null;
  const good = sign(b);
  if (sg.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sg), Buffer.from(good))) return null;
  try { const p = JSON.parse(Buffer.from(b, 'base64url')); return p.exp > Date.now() && has(users(), p.u) ? p.u : null; }
  catch (e) { return null; }
}

// ---- Notificaciones push
const fmt = v => v >= 100 ? v.toFixed(2) : v >= 1 ? v.toFixed(3) : v.toPrecision(4);
async function notify(u, payload) {
  const s = U(u), body = JSON.stringify(payload), dead = new Set();
  await Promise.all(s.subs.map(sub => webpush.sendNotification(sub, body).catch(e => {
    if (e.statusCode === 404 || e.statusCode === 410) dead.add(sub.endpoint); else console.error('push', e.statusCode || e.message);
  })));
  if (dead.size) { s.subs = s.subs.filter(x => !dead.has(x.endpoint)); save(); }
}

// ---- Vigilante de precios (cada 5 segundos)
async function tick() {
  try {
    const r = await fetch('https://data-api.binance.vision/api/v3/ticker/price?symbols=' + encodeURIComponent(JSON.stringify(SYMS)));
    if (!r.ok) return;
    const px = {}; (await r.json()).forEach(t => px[t.symbol] = +t.price);
    const us = users(); let changed = false;
    for (const u of Object.keys(st)) {
      if (!has(us, u)) { delete st[u]; changed = true; continue; }
      const s = st[u], keep = [];
      for (const a of s.alerts) {
        const p = px[a.s];
        if (p != null && ((a.dir > 0 && p >= a.p) || (a.dir < 0 && p <= a.p))) {
          changed = true; notify(u, { title: `${a.s} llegó a ${fmt(a.p)}`, body: `Precio actual: ${fmt(p)}` });
        } else keep.push(a);
      }
      s.alerts = keep;
      if (s.move.on) for (const sy of SYMS) {
        const p = px[sy]; if (p == null) continue;
        const ref = s.move.ref[sy];
        if (ref == null) { s.move.ref[sy] = p; continue; }
        const c = (p / ref - 1) * 100;
        if (Math.abs(c) >= s.move.pct) {
          s.move.ref[sy] = p; changed = true;
          notify(u, { title: `${sy} ${c > 0 ? '▲ subió' : '▼ bajó'} ${Math.abs(c).toFixed(2)}%`, body: `Precio: ${fmt(p)}` });
        }
      }
    }
    if (changed) save();
  } catch (e) { console.error('tick', e.message); }
}
setInterval(tick, 5000);

// ---- API
const fails = new Map();
http.createServer(async (req, res) => {
  const cors = { 'Access-Control-Allow-Origin': ORIGIN, 'Access-Control-Allow-Headers': 'Authorization,Content-Type', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS', 'Vary': 'Origin' };
  const send = (c, o) => { res.writeHead(c, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  try {
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const p = new URL(req.url, 'http://x').pathname;
    let body = {};
    if (req.method === 'POST' || req.method === 'PUT') {
      const ch = []; let n = 0;
      for await (const c of req) { n += c.length; if (n > 3e5) return send(413, {}); ch.push(c); }
      try { body = JSON.parse(Buffer.concat(ch).toString() || '{}'); } catch (e) { return send(400, {}); }
    }

    if (p === '/api/login' && req.method === 'POST') {
      const ip = (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
      const f = fails.get(ip) || { n: 0, t: Date.now() };
      if (Date.now() - f.t > 6e5) { f.n = 0; f.t = Date.now(); }
      if (f.n >= 8) return send(429, { error: 'demasiados intentos' });
      const us = users(), name = String(body.user || ''), r = has(us, name) ? us[name] : null;
      const ok = r && crypto.timingSafeEqual(Buffer.from(hash(String(body.pass || ''), r.salt)), Buffer.from(r.hash));
      if (!ok) { f.n++; fails.set(ip, f); return send(401, { error: 'credenciales' }); }
      return send(200, { token: mk(name) });
    }

    const u = who(req);
    if (!u) return send(401, { error: 'auth' });
    const s = U(u);

    if (p === '/api/me') return send(200, { user: u, vapid: cfg.vapid.publicKey, alerts: s.alerts, move: { on: s.move.on, pct: s.move.pct }, data: s.data });

    if (p === '/api/alerts' && req.method === 'POST') {
      const a = { id: crypto.randomUUID(), s: String(body.s), p: +body.p, dir: body.dir > 0 ? 1 : -1 };
      if (!SYMS.includes(a.s) || !(a.p > 0) || s.alerts.length >= 50) return send(400, { error: 'alerta inválida' });
      s.alerts.push(a); save(); return send(200, a);
    }
    if (p.startsWith('/api/alerts/') && req.method === 'DELETE') {
      const id = p.slice(12); s.alerts = s.alerts.filter(x => x.id !== id); save(); return send(200, { ok: 1 });
    }
    if (p === '/api/move' && req.method === 'PUT') {
      s.move.on = !!body.on; s.move.pct = Math.min(50, Math.max(0.05, +body.pct || 0.5)); s.move.ref = {}; save(); return send(200, { ok: 1 });
    }
    if (p === '/api/data/drawings' && req.method === 'PUT') {
      if (JSON.stringify(body.v || {}).length > 2e5) return send(413, {});
      s.data.drawings = body.v || {}; save(); return send(200, { ok: 1 });
    }
    if (p === '/api/push' && req.method === 'POST') {
      if (!body.endpoint || !String(body.endpoint).startsWith('https://') || !body.keys) return send(400, {});
      s.subs = s.subs.filter(x => x.endpoint !== body.endpoint); s.subs.push({ endpoint: body.endpoint, keys: body.keys });
      s.subs = s.subs.slice(-10); save(); return send(200, { ok: 1 });
    }
    if (p === '/api/test' && req.method === 'POST') {
      await notify(u, { title: 'Notificaciones activadas', body: 'Recibirás aquí tus alertas de precio.' }); return send(200, { ok: 1 });
    }
    send(404, { error: 'no existe' });
  } catch (e) { console.error(e); send(500, { error: 'error' }); }
}).listen(PORT, HOST, () => console.log(`Servidor listo en ${HOST}:${PORT}`));
