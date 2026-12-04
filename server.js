'use strict';
// Servidor de alertas y acceso. Solo necesita Node 18+ y el paquete web-push.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const Ind = require('./indicators.js');

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const ORIGIN = process.env.ALLOWED_ORIGIN || 'https://sapopipon.github.io';
const DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const SYMS = (process.env.SYMBOLS || 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,DOGEUSDT,ADAUSDT,LINKUSDT,PAXGUSDT,XAUUSD,XAUUSDT,BTCUSD').split(',');
const BS = new Set((process.env.BS_SYMBOLS || 'BTCUSD').split(','));   // pares en USD que vienen de Bitstamp (gratis, sin clave)
const LASTPX = {};   // último precio de cada moneda (lo llena tick)
const FUT = new Set((process.env.FUT_SYMBOLS || 'XAUUSDT,XAGUSDT').split(','));   // contratos de Binance Futures (oro, plata): otro servidor de datos
fs.mkdirSync(DIR, { recursive: true });

const F = n => path.join(DIR, n);
const rd = (n, d) => { try { return JSON.parse(fs.readFileSync(F(n), 'utf8')); } catch (e) { return d; } };
const wr = (n, v) => { const t = F(n) + '.tmp'; fs.writeFileSync(t, JSON.stringify(v)); fs.renameSync(t, F(n)); };
const hash = (p, salt) => crypto.scryptSync(p, salt, 32).toString('hex');
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// ---- Fechas (vencimiento de usuarios)
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
const daysLeft = e => Math.round((new Date(e + 'T12:00:00') - new Date(today() + 'T12:00:00')) / 864e5);
const isActive = r => !!r && !r.locked && (!r.exp || r.exp >= today());
const DEFAULT_MAXDEV = parseInt(process.env.DEFAULT_MAXDEV || '2', 10);
const SESS_IDLE = 3 * 864e5;                       // una sesión sin uso por 3 días se libera sola
const maxOf = r => Number.isInteger(r.maxdev) ? r.maxdev : DEFAULT_MAXDEV;
const sessAlive = (x, r) => !!r && x.created >= (r.kickBefore || 0) && Date.now() - x.seen < SESS_IDLE;
const statusOf = r => r.locked ? 'BLOQUEADO' : (r.exp && r.exp < today()) ? 'VENCIDO' : 'ACTIVO';

// ---- Administración de usuarios por línea de comandos (con el servidor encendido o apagado)
const [, , cmd, a1, a2, a3, a4] = process.argv;
if (cmd) {
  const us = rd('users.json', {});
  const dias = n => { const d = parseInt(n, 10); return d >= 1 && d <= 3650 ? d : 30; };
  const die = m => { console.error(m); process.exit(1); };
  if (cmd === 'adduser' && a1 && a2) {
    if (has(us, a1)) die('ya existe');
    const salt = crypto.randomBytes(16).toString('hex');
    us[a1] = { salt, hash: hash(a2, salt), exp: addDays(today(), dias(a3)), locked: false, maxdev: /^\d+$/.test(a4 || '') ? Math.min(50, +a4) : DEFAULT_MAXDEV };
    wr('users.json', us); console.log(us[a1].exp);
  } else if (cmd === 'passwd' && a1 && a2) {
    if (!has(us, a1)) die('no existe');
    const salt = crypto.randomBytes(16).toString('hex');
    us[a1].salt = salt; us[a1].hash = hash(a2, salt); wr('users.json', us); console.log('ok');
  } else if (cmd === 'renew' && a1) {
    if (!has(us, a1)) die('no existe');
    const base = us[a1].exp && us[a1].exp > today() ? us[a1].exp : today();
    us[a1].exp = addDays(base, dias(a2)); wr('users.json', us); console.log(us[a1].exp);
  } else if (cmd === 'lock' && a1) {
    if (!has(us, a1)) die('no existe');
    us[a1].locked = !us[a1].locked; wr('users.json', us); console.log(us[a1].locked ? 'BLOQUEADO' : 'DESBLOQUEADO');
  } else if (cmd === 'deluser' && a1) {
    if (!has(us, a1)) die('no existe');
    delete us[a1]; wr('users.json', us); console.log('ok');
  } else if (cmd === 'expired') {
    let n = 0; for (const k of Object.keys(us)) if (us[k].exp && us[k].exp < today()) { delete us[k]; n++; }
    wr('users.json', us); console.log(n);
  } else if (cmd === 'delall') {
    const n = Object.keys(us).length; wr('users.json', {}); console.log(n);
  } else if (cmd === 'users') {
    console.log(Object.keys(us).join('\n'));
  } else if (cmd === 'list') {
    for (const k of Object.keys(us)) { const r = us[k]; console.log([k, r.exp || 'sin-limite', r.exp ? daysLeft(r.exp) : 9999, statusOf(r)].join('|')); }
  } else if (cmd === 'setdev' && a1) {
    if (!has(us, a1)) die('no existe');
    if (!/^\d+$/.test(a2 || '') || +a2 > 50) die('numero de 0 a 50');
    us[a1].maxdev = +a2; wr('users.json', us); console.log(+a2);
  } else if (cmd === 'kick' && a1) {
    if (!has(us, a1)) die('no existe');
    const ss = rd('sessions.json', {}); let n = 0;
    for (const k of Object.keys(ss)) if (ss[k].u === a1 && sessAlive(ss[k], us[a1])) n++;
    us[a1].kickBefore = Date.now(); wr('users.json', us); console.log(n);
  } else if (cmd === 'kickall') {
    const ss = rd('sessions.json', {}); let n = 0;
    for (const k of Object.keys(ss)) if (has(us, ss[k].u) && sessAlive(ss[k], us[ss[k].u])) n++;
    const t = Date.now(); for (const k of Object.keys(us)) us[k].kickBefore = t;
    wr('users.json', us); console.log(n);
  } else if (cmd === 'conn') {
    const ss = rd('sessions.json', {}), now = Date.now();
    for (const k of Object.keys(ss)) { const x = ss[k]; if (has(us, x.u) && sessAlive(x, us[x.u])) console.log([x.u, x.dev, x.ip, Math.round((now - x.seen) / 1000)].join('|')); }
  } else if (cmd === 'devs') {
    const ss = rd('sessions.json', {});
    for (const k of Object.keys(us)) { let n = 0; for (const i of Object.keys(ss)) if (ss[i].u === k && sessAlive(ss[i], us[k])) n++; console.log([k, n, maxOf(us[k])].join('|')); }
  } else die('Uso: node server.js adduser <usuario> <clave> [dias] [dispositivos] | passwd | renew | lock | setdev | kick | kickall | conn | devs | deluser | expired | delall | users | list');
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
const U = u => { const s = st[u] || (st[u] = { alerts: [], move: { on: false, pct: 0.5, ref: {} }, data: {}, subs: [] }); if (!s.eng) s.eng = { on: false, tfs: ['15m'] }; if (!s.rsi) s.rsi = { on: false, hi: 70, lo: 30, tfs: ['15m'] }; if (!s.harm) s.harm = { on: false, tfs: ['1h'] }; if (!s.strat) s.strat = { on: false, name: 'cruce', tfs: ['15m'] }; if (!s.sig) s.sig = { stoch: false, div: false, hid: false, tfs: ['15m'] }; return s; };

// ---- Sesiones por dispositivo (las guarda solo el servidor en sessions.json)
let sess = rd('sessions.json', {}), sessDirty = false;
const saveSess = () => { sessDirty = false; wr('sessions.json', sess); };
setInterval(() => { if (sessDirty) saveSess(); }, 15000);
function purgeSess() {
  const us = users(); let ch = false;
  for (const k of Object.keys(sess)) if (!has(us, sess[k].u) || !sessAlive(sess[k], us[sess[k].u])) { delete sess[k]; ch = true; }
  if (ch) sessDirty = true;
}
setInterval(purgeSess, 36e5); purgeSess();
const devName = ua => {
  ua = String(ua || '');
  const os = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Otro';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox/.test(ua) ? 'Firefox' : /Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  return os + (br ? ' ' + br : '');
};

// ---- Sesiones (token firmado; si borras al usuario o lo expulsas, deja de valer al instante)
const b64 = s => Buffer.from(s).toString('base64url');
const sign = s => crypto.createHmac('sha256', cfg.secret).update(s).digest('base64url');
const mk = (u, sid) => { const b = b64(JSON.stringify({ u, sid, exp: Date.now() + 30 * 864e5 })); return b + '.' + sign(b); };
function who(req) {
  const [b, sg] = (req.headers.authorization || '').replace(/^Bearer /, '').split('.');
  if (!b || !sg) return null;
  const good = sign(b);
  if (sg.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sg), Buffer.from(good))) return null;
  try {
    const p = JSON.parse(Buffer.from(b, 'base64url')), us = users();
    if (!(p.exp > Date.now() && has(us, p.u) && isActive(us[p.u]))) return null;
    const x = sess[p.sid];
    if (!x || x.u !== p.u || !sessAlive(x, us[p.u])) return null;
    x.seen = Date.now(); sessDirty = true; req._sid = p.sid;
    return p.u;
  }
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
    const px = {}, spot = SYMS.filter(x => !FUT.has(x) && !BS.has(x) && !XAU.has(x)), fut = SYMS.filter(x => FUT.has(x));
    const r = await fetch('https://data-api.binance.vision/api/v3/ticker/price?symbols=' + encodeURIComponent(JSON.stringify(spot)));
    if (r.ok) (await r.json()).forEach(t => px[t.symbol] = +t.price);
    await Promise.all(fut.map(async x => { try { const q = await fetch('https://fapi.binance.com/fapi/v1/ticker/price?symbol=' + x); if (q.ok) px[x] = +(await q.json()).price; } catch (e) {} }));
    await Promise.all(SYMS.filter(x => BS.has(x)).map(async x => { try { const q = await fetch('https://www.bitstamp.net/api/v2/ticker/' + x.toLowerCase() + '/'); if (q.ok) px[x] = +(await q.json()).last; } catch (e) {} }));
    await Promise.all(SYMS.filter(x => XAU.has(x)).map(async x => { try { const t = await xauTicker(); if (t) px[x] = +t.last; } catch (e) {} }));
    if (!Object.keys(px).length) return;
    Object.assign(LASTPX, px);
    const us = users(); let changed = false;
    for (const u of Object.keys(st)) {
      if (!has(us, u)) { delete st[u]; changed = true; continue; }
      if (!isActive(us[u])) continue;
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

// ---- Velas envolventes: se revisa cuando cierra cada vela (solo las temporalidades que algún usuario pidió)
// Temporalidades: las de Binance se piden directo; cualquier otra (minutos, horas o días, ej. 7m, 45m, 90m, 3h) se arma
// juntando velas de la temporalidad de Binance más grande que la divida exactamente. Mínimo 1 minuto, máximo 7 días.
const NATIVE_BS = { '1m': 60e3, '3m': 180e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '2h': 7200e3, '4h': 14400e3, '6h': 21600e3, '12h': 43200e3, '1d': 86400e3, '3d': 259200e3 };
const XAU = new Set((process.env.XAU_SYMBOLS || 'XAUUSD').split(','));   // oro spot real (XAUUSD, como en TradingView)
const NATIVE_X = { '1m': 60e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '1d': 86400e3 };
// Fuente del oro spot: OANDA si hay token (archivo data/oanda.token o variable OANDA_TOKEN): es la misma que muestra TradingView.
// Sin token se usa Yahoo Finance (XAUUSD=X): gratis y sin clave, pero no es oficial y puede limitar el uso.
const oandaToken = () => { try { return (process.env.OANDA_TOKEN || fs.readFileSync(path.join(DIR, 'oanda.token'), 'utf8')).trim(); } catch (e) { return ''; } };
const OANDA_HOST = process.env.OANDA_HOST || 'api-fxpractice.oanda.com';
const GRAN = { 60: 'M1', 300: 'M5', 900: 'M15', 1800: 'M30', 3600: 'H1', 86400: 'D' };
const YF = { 60: ['1m', '7d'], 300: ['5m', '60d'], 900: ['15m', '60d'], 1800: ['30m', '60d'], 3600: ['60m', '730d'], 86400: ['1d', '5y'] };
const goldCache = {};
// ---- Oro spot sin cuenta: Yahoo ya no ofrece XAUUSD, así que el precio spot en vivo se toma de api.gold-api.com
// (gratis, sin clave) cada 5 s y con él se arman velas propias de 1 minuto (se guardan en data/xau1m.json).
// El pasado anterior se completa con futuros de oro COMEX (GC=F de Yahoo) corridos a la altura del spot.
const OWN_FILE = path.join(DIR, 'xau1m.json'), spot = { price: 0, t: 0 }, own = new Map();
try { for (const [k, v] of JSON.parse(fs.readFileSync(OWN_FILE, 'utf8'))) own.set(+k, v); } catch (e) {}
async function pollSpot() {
  try {
    const r = await fetch('https://api.gold-api.com/price/XAU'); if (!r.ok) return;
    const j = await r.json(), p = +j.price; if (!(p > 0)) return;
    const ua = Date.parse(j.updatedAt); if (ua && Date.now() - ua > 600000) return;   // mercado cerrado: el precio no se mueve
    spot.price = p; spot.t = Date.now();
    const m = Math.floor(Date.now() / 60000) * 60, c = own.get(m);
    if (c) { c.h = Math.max(c.h, p); c.l = Math.min(c.l, p); c.c = p; } else own.set(m, { o: p, h: p, l: p, c: p });
  } catch (e) {}
}
setInterval(pollSpot, 5000); pollSpot();
setInterval(() => { try { const keep = [...own].sort((a, b) => a[0] - b[0]).slice(-4320); own.clear(); for (const [k, v] of keep) own.set(k, v); fs.writeFileSync(OWN_FILE, JSON.stringify(keep)); } catch (e) {} }, 60000);
function ownAgg(step) {                          // velas propias de 1 min -> velas de la temporalidad pedida
  const out = [];
  for (const m of [...own.keys()].sort((a, b) => a - b)) {
    const v = own.get(m), b = Math.floor(m / step) * step, L = out[out.length - 1];
    if (L && L.t === b) { L.h = Math.max(L.h, v.h); L.l = Math.min(L.l, v.l); L.c = v.c; } else out.push({ t: b, o: v.o, h: v.h, l: v.l, c: v.c });
  }
  return out;
}
const yfCache = {};
async function yfHist(step) {                    // historial de futuros de oro (GC=F), guardado 5 min
  const c = yfCache[step]; if (c && Date.now() - c.t < 300000) return c.v;
  try {
    const [iv, rg] = YF[step]; let r;
    for (const h of ['query1', 'query2']) {       // si un servidor de Yahoo rechaza, se prueba el otro
      r = await fetch(`https://${h}.finance.yahoo.com/v8/finance/chart/GC%3DF?interval=${iv}&range=${rg}`, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' } });
      if (r.ok) break;
    }
    if (!r.ok) throw new Error('yahoo ' + r.status);
    const res = (await r.json()).chart.result[0], q = res.indicators.quote[0], ts = res.timestamp || [], v = [];
    for (let i = 0; i < ts.length; i++) if ([q.open[i], q.high[i], q.low[i], q.close[i]].every(x => x != null)) v.push({ t: ts[i], o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i] });
    yfCache[step] = { t: Date.now(), v }; return v;
  } catch (e) { if (c) return c.v; throw e; }
}
let basisC = { v: null, t: 0 };
async function getBasis() {                      // diferencia spot - futuros: se mide con la vela propia del mismo minuto
  if (basisC.v !== null && Date.now() - basisC.t < 1800000) return basisC.v;
  if (!(spot.price > 0) || Date.now() - spot.t > 120000) return basisC.v;
  const last = (await yfHist(60)).slice(-1)[0]; if (!last) return basisC.v;
  const o = own.get(last.t);                      // los futuros pueden venir con retraso: se compara con el spot de ese mismo minuto
  basisC = { v: (o ? o.c : spot.price) - last.c, t: Date.now() - (o ? 0 : 1500000) };   // sin vela propia del mismo minuto se vuelve a medir en 5 min
  return basisC.v;
}
async function goldCandles(step, o = {}) {       // -> { ohlc: [{timestamp, open, high, low, close, volume}] }: las últimas `limit` velas hasta `end` (segundos)
  const limit = Math.min(1000, o.limit || 1000), end = o.end || 0, tok = oandaToken(), key = `${tok ? 'o' : 'y'}|${step}|${limit}|${end}`;
  const c = goldCache[key], ttl = end ? 60000 : (step <= 300 ? 2000 : 5000);
  if (tok && c && Date.now() - c.t < ttl) return c.v;
  try {
    let out = [];
    if (tok) {                                    // OANDA (la misma fuente que TradingView)
      const r = await fetch(`https://${OANDA_HOST}/v3/instruments/XAU_USD/candles?granularity=${GRAN[step]}&count=${limit}&price=M&dateTimeFormat=UNIX${end ? '&to=' + end : ''}`, { headers: { Authorization: 'Bearer ' + tok } });
      if (!r.ok) throw new Error('oanda ' + r.status);
      out = ((await r.json()).candles || []).filter(x => x.mid).map(x => ({ timestamp: String(Math.floor(+x.time)), open: x.mid.o, high: x.mid.h, low: x.mid.l, close: x.mid.c, volume: x.volume || 0 }));
      if (Object.keys(goldCache).length > 200) for (const k of Object.keys(goldCache)) delete goldCache[k];
      const v = { ohlc: out }; goldCache[key] = { t: Date.now(), v }; return v;
    }
    let hist = [], err = null;                    // sin token: velas propias (spot) + pasado de futuros ajustado
    try { hist = await yfHist(step); } catch (e) { err = e; }
    const b = (await getBasis().catch(() => null)) || 0, oa = ownAgg(step);
    const cut = !own.size ? Infinity : hist.length ? Math.ceil(Math.min(...own.keys()) / step) * step : 0;   // sin historial de futuros se usan solo las velas propias
    let all = hist.filter(x => x.t < cut).map(x => ({ t: x.t, o: x.o + b, h: x.h + b, l: x.l + b, c: x.c + b })).concat(oa.filter(x => x.t >= cut));
    if (!all.length) throw err || new Error('sin datos del oro');
    if (end) all = all.filter(x => x.t <= end);
    return { ohlc: all.slice(-limit).map(x => ({ timestamp: String(x.t), open: x.o, high: x.h, low: x.l, close: x.c, volume: 0 })) };
  } catch (e) {
    if (Date.now() - (goldCandles.lastLog || 0) > 60000) { goldCandles.lastLog = Date.now(); console.error('oro:', e.message); }   // queda en el registro del servicio
    if (c) return c.v; throw e;
  }
}
async function xauTicker() {                      // precio actual y variación 24 h (con velas de 5 min)
  const g = (await goldCandles(300, { limit: 400 })).ohlc; if (!g.length) return null;
  const last = g[g.length - 1], t24 = +last.timestamp - 86400; let ref = g[0];
  for (const x of g) { if (+x.timestamp <= t24) ref = x; else break; }
  return { last: last.close, open_24: ref.open, percent_change_24: (+last.close / +ref.open - 1) * 100 };
}
const NATIVE = { '1m': 60e3, '3m': 180e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '2h': 7200e3, '4h': 14400e3, '6h': 21600e3, '8h': 28800e3, '12h': 43200e3, '1d': 86400e3 };
function tfMs(tf) {
  if (has(NATIVE, tf)) return NATIVE[tf];
  const m = /^(\d{1,5})([mhd])$/.exec(String(tf));
  const ms = m ? +m[1] * { m: 60e3, h: 3600e3, d: 86400e3 }[m[2]] : 0;
  return ms >= 60e3 && ms <= 7 * 86400e3 ? ms : 0;
}
function tfBase(tf, T = NATIVE) {           // -> [temporalidad base, cuántas velas base forman una]
  const ms = tfMs(tf); if (!ms) return [null, 0];
  if (has(T, tf)) return [tf, 1];
  let b = '1m'; for (const k of Object.keys(T)) if (ms % T[k] === 0 && T[k] < ms && T[k] > T[b]) b = k;
  return [b, ms / T[b]];
}
const engDone = {};            // 'BTCUSDT|15m' -> apertura de la última vela cerrada que ya se revisó
const engulf = Ind.engulf;   // misma regla que la página (indicators.js)
async function engCheck() {
  try {
    const us = users(), want = {};                       // temporalidad -> usuarios que la pidieron
    for (const u of Object.keys(st)) {
      const e = st[u].eng; if (!e || !e.on || !has(us, u) || !isActive(us[u])) continue;
      for (const tf of e.tfs) if (tfMs(tf)) (want[tf] = want[tf] || []).push(u);
    }
    for (const tf of Object.keys(want)) {
      const ms = tfMs(tf), lastOpen = Math.floor((Date.now() - 3000) / ms) * ms - ms;   // última vela ya cerrada (3 s de margen)
      for (const sy of SYMS) {
        const key = sy + '|' + tf;
        if (engDone[key] === lastOpen) continue;
        const prev = engDone[key]; engDone[key] = lastOpen;
        if (prev === undefined) continue;                // la primera vez solo se anota: no se avisa de una vela vieja
        const rows = await getBars(sy, tf, 22);
        if (!rows) { engDone[key] = prev; continue; }    // se reintenta en 10 s
        const i = rows.findIndex(x => x.t === lastOpen);
        const dir = i > 0 ? engulf(rows, i) : null;
        if (!dir) continue;
        const c = rows[i], body = (c.c / c.o - 1) * 100;
        const title = `${dir === 'up' ? '▲ Envolvente alcista' : '▼ Envolvente bajista'} · ${sy.replace('USDT', '')} ${tf}`;
        console.log(`envolvente ${dir} ${sy} ${tf} -> ${want[tf].join(',')}`);
        for (const u of want[tf]) notify(u, { title, body: `Cierre ${fmt(c.c)} · cuerpo ${body >= 0 ? '+' : ''}${body.toFixed(2)}%` });
      }
    }
  } catch (e) { console.error('eng', e.message); }
}
setInterval(engCheck, 10000);

// ---- Stoch RSI y divergencias: se revisa al cerrar cada vela (solo temporalidades que algún usuario pidió)
const sigDone = {}, sigSeen = {};
async function getBars(sy, tf, need) {      // need = cuántas velas (de la temporalidad pedida) hacen falta como mínimo
  const isBs = BS.has(sy), isX = XAU.has(sy), T = isBs ? NATIVE_BS : isX ? NATIVE_X : NATIVE, [bs, k] = tfBase(tf, T); if (!bs) return null;
  const ms = tfMs(tf), total = Math.min(4000, need * k + k + 2);
  let rows = [], end = null;
  while (rows.length < total) {
    const lim = Math.min(1000, total - rows.length);
    let kl;
    if (isX) {                                  // oro spot: Yahoo / OANDA
      let g; try { g = await goldCandles(T[bs] / 1000, { limit: lim, end: end ? Math.floor(end / 1000) : 0 }); } catch (e) { if (!rows.length) return null; break; }
      kl = g.ohlc.map(x => [+x.timestamp * 1000, x.open, x.high, x.low, x.close, x.volume]);
    } else {
      const url = isBs ? `https://www.bitstamp.net/api/v2/ohlc/${sy.toLowerCase()}/?step=${T[bs] / 1000}&limit=${lim}${end ? '&end=' + Math.floor(end / 1000) : ''}`
        : `${FUT.has(sy) ? 'https://fapi.binance.com/fapi/v1' : 'https://data-api.binance.vision/api/v3'}/klines?symbol=${sy}&interval=${bs}&limit=${lim}${end ? '&endTime=' + end : ''}`;
      const r = await fetch(url);
      if (!r.ok) { if (!rows.length) return null; break; }
      const j = await r.json(); kl = isBs ? ((j.data && j.data.ohlc) || []).map(x => [+x.timestamp * 1000, x.open, x.high, x.low, x.close, x.volume]) : j;
    }
    if (!kl.length) break;
    rows = kl.map(x => ({ t: x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +x[5] })).concat(rows); end = kl[0][0] - 1;
    if (isX && kl.length < lim) break;          // Yahoo entrega todo el rango de una vez: no hay más páginas
  }
  if (k > 1) {                                // juntar velas base en grupos de la temporalidad pedida
    const g = [];
    for (const x of rows) { const b = Math.floor(x.t / ms) * ms, L = g[g.length - 1]; if (L && L.t === b) { L.h = Math.max(L.h, x.h); L.l = Math.min(L.l, x.l); L.c = x.c; L.v += x.v; } else g.push({ ...x, t: b }); }
    rows = g;
  }
  return rows;
}
async function sigCheck() {
  try {
    const us = users(), want = {};
    for (const u of Object.keys(st)) {
      const g = st[u].sig; if (!g || !(g.stoch || g.div) || !has(us, u) || !isActive(us[u])) continue;
      for (const tf of g.tfs) if (tfMs(tf)) (want[tf] = want[tf] || []).push(u);
    }
    for (const tf of Object.keys(want)) {
      const ms = tfMs(tf), lastOpen = Math.floor((Date.now() - 3000) / ms) * ms - ms;
      for (const sy of SYMS) {
        const key = sy + '|' + tf;
        if (sigDone[key] === lastOpen) continue;
        const prev = sigDone[key]; sigDone[key] = lastOpen;
        if (prev === undefined) continue;                // la primera vez solo se anota
        const rows = await getBars(sy, tf, 400);
        if (!rows) { sigDone[key] = prev; continue; }
        const i = rows.findIndex(x => x.t === lastOpen); if (i < 60) continue;
        const bars = rows.slice(0, i + 1), coin = sy.replace('USDT', ''), msgs = [];
        const e = Ind.stochRsi(bars.map(b => b.c)).ev.find(x => x.i === i);
        if (e) msgs.push({ k: 'stoch', title: `Stoch RSI ${e.dir > 0 ? '▲ sale de sobreventa' : '▼ sale de sobrecompra'} · ${coin} ${tf}`, body: `Cierre ${fmt(bars[i].c)}` });
        for (const hid of [false, true]) {
          if (!want[tf].some(u => st[u].sig.div && !!st[u].sig.hid === hid)) continue;
          for (const d of Ind.divAt(bars, i, { hidden: hid })) {
            const k2 = `${key}|${d.kind}|${hid}`, pt = bars[d.p].t;
            if (sigSeen[k2] === pt) continue; sigSeen[k2] = pt;   // un aviso por pivote
            msgs.push({ k: 'div', hid, title: `${d.kind === 'neg' ? '▼ Divergencia bajista' : '▲ Divergencia alcista'}${hid ? ' oculta' : ''} · ${coin} ${tf}`, body: `${d.count} indicadores: ${d.names.join(', ')}` });
          }
        }
        for (const m of msgs) for (const u of want[tf]) { const g = st[u].sig; if (m.k === 'stoch' ? g.stoch : (g.div && !!g.hid === m.hid)) notify(u, { title: m.title, body: m.body }); }
        if (msgs.length) console.log(`senal ${sy} ${tf}: ${msgs.map(m => m.title).join(' | ')}`);
      }
    }
  } catch (e) { console.error('sig', e.message); }
}
setInterval(sigCheck, 10000);

// ---- Alerta RSI: avisa EN VIVO cuando el RSI (14) toca la línea superior o la inferior.
// Se guarda el estado del RSI al cierre de la última vela y se recalcula con el precio actual cada 5 s.
const rsiC = {}, rsiZ = {};
async function rsiCheck() {
  try {
    const us = users(), want = {};
    for (const u of Object.keys(st)) {
      const g = st[u].rsi; if (!g || !g.on || !has(us, u) || !isActive(us[u])) continue;
      for (const tf of g.tfs) if (tfMs(tf)) (want[tf] = want[tf] || []).push(u);
    }
    for (const tf of Object.keys(want)) {
      const ms = tfMs(tf), open = Math.floor(Date.now() / ms) * ms;
      for (const sy of SYMS) {
        const key = sy + '|' + tf, px = LASTPX[sy]; if (px == null) continue;
        let c = rsiC[key];
        if (!c || c.open !== open) {                       // vela nueva: recalcular con las velas ya cerradas
          const rows = await getBars(sy, tf, 300); if (!rows) continue;
          const state = Ind.rsiState(rows.filter(x => x.t < open).map(x => x.c), 14); if (!state) continue;
          c = rsiC[key] = { open, ...state };
        }
        const ch = px - c.last, ag = (c.ag * 13 + Math.max(ch, 0)) / 14, al = (c.al * 13 + Math.max(-ch, 0)) / 14;
        const v = al === 0 ? 100 : 100 - 100 / (1 + ag / al), coin = sy.replace('USDT', '');
        for (const u of want[tf]) {
          const g = st[u].rsi, zk = u + '|' + key, z = rsiZ[zk];
          if (z === undefined) { rsiZ[zk] = v >= g.hi ? 'hi' : v <= g.lo ? 'lo' : ''; continue; }   // primera vez: solo se anota la zona
          if (v >= g.hi && z !== 'hi') { rsiZ[zk] = 'hi'; notify(u, { title: `RSI ▲ toca ${g.hi} (sobrecompra) · ${coin} ${tf}`, body: `RSI ${v.toFixed(1)} · precio ${fmt(px)}` }); }
          else if (v <= g.lo && z !== 'lo') { rsiZ[zk] = 'lo'; notify(u, { title: `RSI ▼ toca ${g.lo} (sobreventa) · ${coin} ${tf}`, body: `RSI ${v.toFixed(1)} · precio ${fmt(px)}` }); }
          else if ((z === 'hi' && v < g.hi - 2) || (z === 'lo' && v > g.lo + 2)) rsiZ[zk] = '';       // se vuelve a armar al salir de la zona
        }
      }
    }
  } catch (e) { console.error('rsi', e.message); }
}
setInterval(rsiCheck, 5000);

// ---- Patrones armónicos: se revisa al cerrar cada vela; avisa cuando el precio se acerca a la zona de giro (PRZ)
const harmDone = {}, harmSeen = {};
async function harmCheck() {
  try {
    const us = users(), want = {};
    for (const u of Object.keys(st)) {
      const g = st[u].harm; if (!g || !g.on || !has(us, u) || !isActive(us[u])) continue;
      for (const tf of g.tfs) if (tfMs(tf)) (want[tf] = want[tf] || []).push(u);
    }
    for (const tf of Object.keys(want)) {
      const ms = tfMs(tf), lastOpen = Math.floor((Date.now() - 3000) / ms) * ms - ms;
      for (const sy of SYMS) {
        const key = sy + '|' + tf;
        if (harmDone[key] === lastOpen) continue;
        const prev = harmDone[key]; harmDone[key] = lastOpen;
        if (prev === undefined) continue;
        const rows = await getBars(sy, tf, 400);
        if (!rows) { harmDone[key] = prev; continue; }
        const i = rows.findIndex(x => x.t === lastOpen); if (i < 60) continue;
        const h = Ind.harmonics(rows.slice(0, i + 1)); if (!h) continue;
        const k2 = `${key}|${h.name}|${h.dir}|${h.d.toFixed(2)}`;
        if (harmSeen[k2]) continue;                          // el mismo patrón no se repite
        if (Object.keys(harmSeen).length > 3000) for (const k of Object.keys(harmSeen)) delete harmSeen[k];
        harmSeen[k2] = 1;
        const coin = sy.replace('USDT', ''), msg = { title: `Armónico ${h.name} ${h.dir === 'BUY' ? 'alcista ▲' : 'bajista ▼'} · ${coin} ${tf}`, body: `PRZ ${fmt(h.d)} · precio ${fmt(rows[i].c)} (${h.dist.toFixed(1)} %) · SL ${fmt(h.sl)} · TP1 ${fmt(h.tp1)} · ${h.strength === 'STRONG' ? 'fuerte' : 'vigilar'}` };
        for (const u of want[tf]) notify(u, msg);
        console.log(`armonico ${sy} ${tf}: ${msg.title}`);
      }
    }
  } catch (e) { console.error('harm', e.message); }
}
setInterval(harmCheck, 10000);

// ---- Estrategias (cruce de medias, cruce + sesión, RSI en tendencia): avisa la señal al cerrar la vela
const stratDone = {};
async function stratCheck() {
  try {
    const us = users(), want = {};
    for (const u of Object.keys(st)) {
      const g = st[u].strat; if (!g || !g.on || !has(us, u) || !isActive(us[u]) || !Ind.STR[g.name]) continue;
      for (const tf of g.tfs) if (tfMs(tf)) (want[tf] = want[tf] || []).push({ u, name: g.name });
    }
    for (const tf of Object.keys(want)) {
      const ms = tfMs(tf), lastOpen = Math.floor((Date.now() - 3000) / ms) * ms - ms;
      for (const sy of SYMS) {
        const key = sy + '|' + tf;
        if (stratDone[key] === lastOpen) continue;
        const prev = stratDone[key]; stratDone[key] = lastOpen;
        if (prev === undefined) continue;
        const rows = await getBars(sy, tf, 400);
        if (!rows) { stratDone[key] = prev; continue; }
        const i = rows.findIndex(x => x.t === lastOpen); if (i < 210) continue;
        const bars = rows.slice(0, i + 1), coin = sy.replace('USDT', ''), c = bars[i].c;
        for (const name of [...new Set(want[tf].map(w => w.name))]) {
          const g = Ind.strat(name, bars).find(x => x.i === i); if (!g) continue;
          const msg = { title: `${g.dir > 0 ? 'COMPRA ▲' : 'VENTA ▼'} · ${Ind.STR[name]} · ${coin} ${tf}`, body: `Cierre ${fmt(c)} · SL ${fmt(c - g.dir * g.atr * 2)} · TP ${fmt(c + g.dir * g.atr * 3)} (2× / 3× ATR)` };
          for (const w of want[tf]) if (w.name === name) notify(w.u, msg);
          console.log(`estrategia ${sy} ${tf}: ${msg.title}`);
        }
      }
    }
  } catch (e) { console.error('strat', e.message); }
}
setInterval(stratCheck, 10000);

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
      if (!isActive(r)) return send(403, { error: r.locked ? 'bloqueado' : 'vencido' });
      const mine = Object.keys(sess).filter(k => sess[k].u === name && sessAlive(sess[k], r)).length, mx = maxOf(r);
      if (mx > 0 && mine >= mx) return send(403, { error: 'limite' });
      const sid = crypto.randomBytes(12).toString('hex'), now = Date.now();
      sess[sid] = { u: name, ip, dev: devName(req.headers['user-agent']), created: now, seen: now }; saveSess();
      return send(200, { token: mk(name, sid) });
    }

    const u = who(req);
    if (!u) return send(401, { error: 'auth' });
    const s = U(u);

    if (p === '/api/logout' && req.method === 'POST') { delete sess[req._sid]; saveSess(); return send(200, { ok: 1 }); }
    if (p === '/api/me') { const ru = users()[u], nd = Object.keys(sess).filter(k => sess[k].u === u && sessAlive(sess[k], ru)).length; return send(200, { user: u, dev: { n: nd, max: maxOf(ru) }, exp: ru.exp || null, days: ru.exp ? daysLeft(ru.exp) : null, vapid: cfg.vapid.publicKey, alerts: s.alerts, move: { on: s.move.on, pct: s.move.pct }, eng: s.eng, sig: s.sig, rsi: s.rsi, harm: s.harm, strat: s.strat, data: s.data }); }

    if ((p === '/api/xau/ohlc' || p === '/api/xau/ticker') && req.method === 'GET') {   // oro spot (XAUUSD): la app lo pide por aquí
      const q = new URL(req.url, 'http://x').searchParams;
      if (!XAU.has(String(q.get('pair') || '').toUpperCase())) return send(400, {});
      try {
        if (p === '/api/xau/ticker') { const t = await xauTicker(); return t ? send(200, { ...t, symbol: 'XAUUSD' }) : send(502, {}); }
        const step = +q.get('step'); if (!has(YF, step)) return send(400, {});
        return send(200, { data: await goldCandles(step, { limit: +q.get('limit') || 1000, end: +q.get('end') || 0 }) });
      } catch (e) { return send(502, { error: String(e.message).slice(0, 60) }); }
    }
    if ((p === '/api/bs/ohlc' || p === '/api/bs/ticker') && req.method === 'GET') {   // datos públicos de Bitstamp: la app los pide por aquí
      const q = new URL(req.url, 'http://x').searchParams, pair = String(q.get('pair') || '').toUpperCase();
      if (!BS.has(pair)) return send(400, {});
      let url;
      if (p === '/api/bs/ticker') url = `https://www.bitstamp.net/api/v2/ticker/${pair.toLowerCase()}/`;
      else {
        const step = +q.get('step'), end = +q.get('end') || 0;
        if (!Object.values(NATIVE_BS).includes(step * 1000)) return send(400, {});
        url = `https://www.bitstamp.net/api/v2/ohlc/${pair.toLowerCase()}/?step=${step}&limit=${Math.min(1000, Math.max(1, +q.get('limit') || 1000))}${end ? '&end=' + Math.floor(end) : ''}`;
      }
      const r = await fetch(url); if (!r.ok) return send(502, {});
      const j = await r.json(); return send(200, p === '/api/bs/ticker' ? { ...j, symbol: pair } : j);
    }
    if (p === '/api/alerts' && req.method === 'POST') {
      const a = { id: crypto.randomUUID(), s: String(body.s), p: +body.p, dir: body.dir > 0 ? 1 : -1 };
      if (!SYMS.includes(a.s) || !(a.p > 0) || s.alerts.length >= 50) return send(400, { error: 'alerta inválida' });
      s.alerts.push(a); save(); return send(200, a);
    }
    if (p.startsWith('/api/alerts/') && req.method === 'DELETE') {
      const id = p.slice(12); s.alerts = s.alerts.filter(x => x.id !== id); save(); return send(200, { ok: 1 });
    }
    if (p === '/api/eng' && req.method === 'PUT') {
      const tfs = (Array.isArray(body.tfs) ? body.tfs : []).filter(t => tfMs(t)).slice(0, 6);
      s.eng = { on: !!body.on, tfs: tfs.length ? [...new Set(tfs)] : ['15m'] }; save(); return send(200, { ok: 1 });
    }
    if (p === '/api/data/tfs' && req.method === 'PUT') {      // temporalidades personalizadas del usuario para el gráfico
      s.data.tfs = (Array.isArray(body.v) ? body.v : []).map(String).filter(t => /^\d{1,5}[smhd]$/.test(t)).slice(0, 12); save(); return send(200, { ok: 1 });
    }
    if (p === '/api/rsi' && req.method === 'PUT') {
      const num = (v, d) => { v = +v; return Number.isFinite(v) ? v : d; };
      const hi = Math.min(99, Math.max(51, num(body.hi, 70))), lo = Math.min(49, Math.max(1, num(body.lo, 30)));
      const tfs = (Array.isArray(body.tfs) ? body.tfs : []).filter(t => tfMs(t)).slice(0, 6);
      s.rsi = { on: !!body.on, hi, lo, tfs: tfs.length ? [...new Set(tfs)] : ['15m'] };
      for (const k of Object.keys(rsiZ)) if (k.startsWith(u + '|')) delete rsiZ[k];
      save(); return send(200, { ok: 1 });
    }
    if (p === '/api/strat' && req.method === 'PUT') {
      const tfs = (Array.isArray(body.tfs) ? body.tfs : []).filter(t => tfMs(t)).slice(0, 6);
      s.strat = { on: !!body.on, name: Ind.STR[body.name] ? body.name : 'cruce', tfs: tfs.length ? [...new Set(tfs)] : ['15m'] }; save(); return send(200, { ok: 1 });
    }
    if (p === '/api/harm' && req.method === 'PUT') {
      const tfs = (Array.isArray(body.tfs) ? body.tfs : []).filter(t => tfMs(t)).slice(0, 6);
      s.harm = { on: !!body.on, tfs: tfs.length ? [...new Set(tfs)] : ['1h'] }; save(); return send(200, { ok: 1 });
    }
    if (p === '/api/sig' && req.method === 'PUT') {
      const tfs = (Array.isArray(body.tfs) ? body.tfs : []).filter(t => tfMs(t)).slice(0, 6);
      s.sig = { stoch: !!body.stoch, div: !!body.div, hid: !!body.hid, tfs: tfs.length ? [...new Set(tfs)] : ['15m'] }; save(); return send(200, { ok: 1 });
    }
    if (p === '/api/move' && req.method === 'PUT') {
      s.move.on = !!body.on; s.move.pct = Math.min(50, Math.max(0.05, +body.pct || 0.5)); s.move.ref = {}; save(); return send(200, { ok: 1 });
    }
    if ((p === '/api/data/drawings' || p === '/api/data/sim') && req.method === 'PUT') {
      if (JSON.stringify(body.v || {}).length > 2e5) return send(413, {});
      s.data[p.slice(10)] = body.v || {}; save(); return send(200, { ok: 1 });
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
