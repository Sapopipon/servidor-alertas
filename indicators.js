'use strict';
// Indicadores compartidos (servidor, engtest.js y la página). Velas: {o, h, l, c, v}.
// Portado de: "Divergence for many indicator v3" (© LonesomeTheBlue, MPL 2.0, https://mozilla.org/MPL/2.0/)
// y "Dual MACD With Pilot Background + Stoch RSI Alert" (gman4). Reescrito en JavaScript.
(function (root) {
  const N = NaN, fin = Number.isFinite, nz = v => (fin(v) ? v : 0);
  const sma = (a, n) => a.map((_, i) => { if (i < n - 1) return N; let s = 0; for (let k = i - n + 1; k <= i; k++) s += a[k]; return s / n; });
  const ema = (a, n) => { const k = 2 / (n + 1), o = []; let e = N; for (const x of a) { if (fin(x)) e = fin(e) ? x * k + e * (1 - k) : x; o.push(e); } return o; };
  const rma = (a, n) => {            // como Pine: arranca con el promedio simple de los primeros n valores
    const o = new Array(a.length).fill(N); let e = N, c = 0, s = 0;
    for (let i = 0; i < a.length; i++) {
      const x = a[i]; if (!fin(x)) continue;
      if (!fin(e)) { s += x; if (++c === n) { e = s / n; o[i] = e; } } else { e = (e * (n - 1) + x) / n; o[i] = e; }
    }
    return o;
  };
  const rsi = (c, n) => {
    const up = c.map((x, i) => i ? Math.max(x - c[i - 1], 0) : N), dn = c.map((x, i) => i ? Math.max(c[i - 1] - x, 0) : N);
    const u = rma(up, n), d = rma(dn, n);
    return c.map((_, i) => !fin(u[i]) || !fin(d[i]) ? N : d[i] === 0 ? 100 : 100 - 100 / (1 + u[i] / d[i]));
  };
  const macd = (c, f, s, g) => { const a = ema(c, f), b = ema(c, s), m = c.map((_, i) => a[i] - b[i]), sg = ema(m, g); return { m, s: sg, h: m.map((x, i) => x - sg[i]) }; };
  const stoch = (src, hi, lo, n) => src.map((x, i) => {
    if (i < n - 1) return N; let h = -Infinity, l = Infinity;
    for (let k = i - n + 1; k <= i; k++) { if (hi[k] > h) h = hi[k]; if (lo[k] < l) l = lo[k]; }
    return h - l > 0 ? 100 * (x - l) / (h - l) : N;
  });

  // ---- Stoch RSI con avisos al salir de los extremos (como el script de gman4)
  function stochRsi(c, o) {
    o = Object.assign({ rsiLen: 14, len: 14, smooth: 3, upper: 99.9, lower: 0.2 }, o);
    const r = rsi(c, o.rsiLen), k = sma(stoch(r, r, r, o.len), o.smooth), ev = [];
    let up = false, dn = false;
    for (let i = 0; i < k.length; i++) {
      const x = k[i]; if (!fin(x)) continue;
      if (x > o.upper) up = true; if (x < o.lower) dn = true;
      if (up && x < o.upper) { up = false; ev.push({ i, dir: -1 }); }   // volvió a bajar desde sobrecompra
      if (dn && x > o.lower) { dn = false; ev.push({ i, dir: 1 }); }    // volvió a subir desde sobreventa
    }
    return { k, ev };
  }

  // ---- Los 11 indicadores del script de divergencias
  const NAMES = ['RSI', 'MACD', 'MACD Hist', 'Momentum', 'CCI', 'OBV', 'Stoch', 'Diosc', 'VWMACD', 'CMF', 'MFI'];
  function calc(B) {
    const c = B.map(b => b.c), h = B.map(b => b.h), l = B.map(b => b.l), v = B.map(b => b.v), n = B.length, X = {};
    X.RSI = rsi(c, 14);
    const m = macd(c, 12, 26, 9); X.MACD = m.m; X['MACD Hist'] = m.h;
    X.Momentum = c.map((x, i) => i >= 10 ? x - c[i - 10] : N);
    const ma = sma(c, 10);
    X.CCI = c.map((x, i) => { if (i < 9) return N; let d = 0; for (let k = i - 9; k <= i; k++) d += Math.abs(c[k] - ma[i]); d /= 10; return d ? (x - ma[i]) / (0.015 * d) : N; });
    let ob = 0; X.OBV = c.map((x, i) => { if (i) ob += x > c[i - 1] ? v[i] : x < c[i - 1] ? -v[i] : 0; return ob; });
    X.Stoch = sma(stoch(c, h, l, 14), 3);
    const DI = c.map((_, i) => i ? (h[i] - h[i - 1]) + (l[i] - l[i - 1]) : N);
    const tr = c.map((_, i) => i ? Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])) : h[i] - l[i]);
    const a = rma(DI, 14), t = rma(tr, 14); let last = N;
    X.Diosc = c.map((_, i) => { const x = 100 * a[i] / t[i]; if (fin(x)) last = x; return last; });   // fixnan
    const cv = c.map((x, i) => x * v[i]), s12 = sma(cv, 12), v12 = sma(v, 12), s26 = sma(cv, 26), v26 = sma(v, 26);
    X.VWMACD = c.map((_, i) => s12[i] / v12[i] - s26[i] / v26[i]);
    const cm = c.map((x, i) => (h[i] === l[i] ? 0 : ((x - l[i]) - (h[i] - x)) / (h[i] - l[i])) * v[i]), c21 = sma(cm, 21), v21 = sma(v, 21);
    X.CMF = c.map((_, i) => c21[i] / v21[i]);
    const tp = c.map((x, i) => (h[i] + l[i] + x) / 3), ps = tp.map((x, i) => i && x > tp[i - 1] ? x * v[i] : 0), ng = tp.map((x, i) => i && x < tp[i - 1] ? x * v[i] : 0);
    X.MFI = c.map((_, i) => { if (i < 14) return N; let p = 0, q = 0; for (let k = i - 13; k <= i; k++) { p += ps[k]; q += ng[k]; } return q === 0 ? 100 : 100 - 100 / (1 + p / q); });
    return X;
  }
  const isPiv = (S, q, lb, rb, top) => {
    for (let k = 1; k <= lb; k++) if (top ? !(S[q] > S[q - k]) : !(S[q] < S[q - k])) return false;
    for (let k = 1; k <= rb; k++) if (top ? !(S[q] > S[q + k]) : !(S[q] < S[q + k])) return false;
    return true;
  };
  function nocut(a, j, len, top) {    // ninguna línea del indicador cruza la recta entre los dos puntos
    const d = (a[j] - nz(a[j - len])) / len; let ln = a[j] - d;
    for (let x = 1; x < len; x++) { const v = nz(a[j - x]); if (top ? v > ln : v < ln) return false; ln -= d; }
    return true;
  }
  const DEF = { lb: 5, rb: 5, hidden: false, cut: true, min: 1, maxBack: 200 };
  // Divergencias en la vela j (solo con pivotes ya confirmados). Devuelve [{i,p,kind:'neg'|'pos',hidden,count,names,y1,y2}]
  function divCore(B, X, j, o) {
    const res = [], C = B.map(b => b.c);
    for (const kind of ['neg', 'pos']) {
      const top = kind === 'neg', S = B.map(b => top ? b.h : b.l);
      if (j < o.lb) continue;
      let p = -1; for (let q = j - o.rb; q >= o.lb; q--) if (isPiv(S, q, o.lb, o.rb, top)) { p = q; break; }
      const len = j - p; if (p < 0 || len < 2 || len > o.maxBack) continue;
      let ok = true; for (let k = 1; k <= o.lb; k++) if (top ? !(S[j] > S[j - k]) : !(S[j] < S[j - k])) { ok = false; break; }
      if (!ok) continue;
      const reg = top ? S[j] > S[p] : S[j] < S[p], hid = top ? S[j] < S[p] : S[j] > S[p];
      if (o.hidden ? !hid : !reg) continue;
      const d = (S[j] - S[p]) / len; let ln = S[j] - d, empty = true;
      for (let x = 1; x < len; x++) { if (top ? C[j - x] > ln : C[j - x] < ln) { empty = false; break; } ln -= d; }
      if (!empty) continue;
      const names = [];
      for (const nm of NAMES) {
        const a = X[nm], v0 = a[p], v1 = a[j]; if (!fin(v0) || !fin(v1)) continue;
        const cond = o.hidden ? (top ? v0 < v1 : v0 > v1) : (top ? v0 > v1 : v0 < v1);
        if (cond && (!o.cut || nocut(a, j, len, top))) names.push(nm);
      }
      if (names.length >= o.min) res.push({ i: j, p, kind, hidden: !!o.hidden, count: names.length, names, y1: S[p], y2: S[j] });
    }
    return res;
  }
  const divAt = (B, j, o) => divCore(B, calc(B), j, Object.assign({}, DEF, o));
  function divAll(B, o) { o = Object.assign({}, DEF, o); const X = calc(B), out = []; for (let j = 40; j < B.length; j++) out.push(...divCore(B, X, j, o)); return out; }

  // ---- Velas envolventes (k: velas {o, c})
  function engulf(k, i) {
    if (i < 12) return null;
    const bd = x => Math.abs(x.c - x.o), c = k[i], p = k[i - 1], bc = bd(c), bp = bd(p);
    if (!bc || !bp) return null;
    let avg = 0; for (let j = i - 10; j < i; j++) avg += bd(k[j]); avg /= 10;
    if (bc < avg) return null;
    const tol = bp * 0.1;
    if (p.c < p.o && c.c > c.o && c.o <= p.c + tol && c.c >= p.o && k[i - 2].c < k[i - 5].c) return 'up';
    if (p.c > p.o && c.c < c.o && c.o >= p.c - tol && c.c <= p.o && k[i - 2].c > k[i - 5].c) return 'down';
    return null;
  }
  // Estado del RSI en la última vela cerrada: sirve para calcular el RSI "en vivo" con el precio actual (Wilder)
  const rsiState = (c, n) => {
    const up = c.map((x, i) => i ? Math.max(x - c[i - 1], 0) : N), dn = c.map((x, i) => i ? Math.max(c[i - 1] - x, 0) : N);
    const u = rma(up, n), d = rma(dn, n), i = c.length - 1;
    return i > n && fin(u[i]) && fin(d[i]) ? { ag: u[i], al: d[i], last: c[i] } : null;
  };
  // ---- Multi Oscillator (portado del script "Multi Oscillator" de Pine v3, valores por defecto):
  // Osc 1 = precio (cuerpo de la vela + soporte/resistencia por mechas), Osc 2 = flow (cambio de precio), Osc 3 = volumen.
  // Cada señal pasa por: filtro Laguerre(8) -> pasa-altos de Ehlers(30) -> normalización RMS(30).
  const laguerre = (x, len) => {
    const a = Math.exp((1 - len) / 20), o = []; let l0 = 0, l1 = 0, l2 = 0, l3 = 0;
    for (const v of x) {
      const p0 = l0, p1 = l1, p2 = l2;
      l0 = a * nz(v) + (1 - a) * p0; l1 = -(1 - a) * l0 + p0 + (1 - a) * l1; l2 = -(1 - a) * l1 + p1 + (1 - a) * l2; l3 = -(1 - a) * l2 + p2 + (1 - a) * l3;
      o.push((l0 + 2 * l1 + 2 * l2 + l3) / 6);
    }
    return o;
  };
  const highPass = (x, len) => {
    const w = Math.SQRT2 * Math.PI / len, al = (Math.cos(w) + Math.sin(w) - 1) / Math.cos(w), k = (1 - al / 2) * (1 - al / 2), o = []; let y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const y = k * (nz(x[i]) - 2 * (i > 0 ? nz(x[i - 1]) : 0) + (i > 1 ? nz(x[i - 2]) : 0)) + 2 * (1 - al) * y1 - (1 - al) * (1 - al) * y2;
      o.push(y); y2 = y1; y1 = y;
    }
    return o;
  };
  const normRms = (x, len) => x.map((v, i) => { let s = 0; for (let k = 0; k < len; k++) s += i - k >= 0 ? x[i - k] * x[i - k] : 0; return s > 0 ? v / Math.sqrt(s / len) : 0; });
  const oscOf = x => normRms(highPass(laguerre(x, 8), 30), 30);
  function multiOsc(B) {
    const n = B.length, flow = B.map((b, i) => i ? (b.h + b.l + b.c) / 3 - (B[i - 1].h + B[i - 1].l + B[i - 1].c) / 3 : 0);
    const sg = (a, b) => (a > b ? 1 : a < b ? -1 : 0);
    const tw = B.map((b, i) => (b.h + Math.max(b.c, b.o)) / 2 * (i ? sg(b.h, B[i - 1].h) : 0));
    const bw = B.map((b, i) => (Math.min(b.c, b.o) + b.l) / 2 * (i ? sg(b.l, B[i - 1].l) : 0));
    const top = oscOf(tw), bot = oscOf(bw), diff = [], col = [];
    for (let i = 0; i < n; i++) {
      const t = top[i], b = bot[i];
      diff.push(b > 0 && t > 0 ? Math.abs(b - t) : b < 0 && t < 0 ? -Math.abs(b - t) : t + b);   // igual que el original
      col.push(Math.abs(b) >= Math.abs(t) ? (b >= 0 ? 'rgba(0,255,0,0.44)' : 'rgba(0,248,0,0.19)') : (t <= 0 ? 'rgba(255,64,64,0.56)' : 'rgba(248,64,64,0.31)'));
    }
    return {
      body: oscOf(B.map(b => (b.c + b.o) / 2)), flow: oscOf(flow), diff, col,
      vol: oscOf(B.map(b => b.h === b.l ? 0 : b.v * (2 * b.c - b.l - b.h) / (b.h - b.l))),
    };
  }

  // ---- Patrones armónicos XABCD (portado de "harmonic-scanner-ai", MIT). Es un escáner de reglas (Fibonacci), no una predicción.
  const PAT = {
    Gartley: { ab_xa: [0.55, 0.70], bc_ab: [0.35, 0.92], cd_bc: [1.2, 1.7], xd_xa: [0.72, 0.85] },
    Bat: { ab_xa: [0.35, 0.55], bc_ab: [0.35, 0.92], cd_bc: [1.5, 2.8], xd_xa: [0.82, 0.95] },
    Butterfly: { ab_xa: [0.70, 0.87], bc_ab: [0.35, 0.92], cd_bc: [1.5, 2.8], xd_xa: [1.15, 1.40] },
    Crab: { ab_xa: [0.35, 0.65], bc_ab: [0.35, 0.92], cd_bc: [2.0, 3.8], xd_xa: [1.50, 1.72] },
    Shark: { ab_xa: [0.40, 0.65], bc_ab: [1.0, 1.7], cd_bc: [1.5, 2.4], xd_xa: [0.82, 0.95] },
    Stingray: { ab_xa: [0.55, 0.75], bc_ab: [0.75, 1.0], cd_bc: [0.8, 1.5], xd_xa: [1.40, 1.70] },
  };
  const inR = (v, r, f) => v >= r[0] * (f ? f[0] : 1) && v <= r[1] * (f ? f[1] : 1);
  function emaSeed(c, p) { if (c.length < p) return c[c.length - 1]; const k = 2 / (p + 1); let e = 0; for (let i = 0; i < p; i++) e += c[i]; e /= p; for (let i = p; i < c.length; i++) e = (c[i] - e) * k + e; return e; }
  function harmonics(B, o) {
    o = Object.assign({ minRR: 1.3, maxDist: 5, minSwing: 0.3 }, o);
    const n = B.length; if (n < 30) return null;
    const cur = B[n - 1].c, c = B.map(b => b.c), rsiLast = rsi(c, 14)[n - 1], e20 = emaSeed(c, 20), e50 = emaSeed(c, 50), up = e20 > e50, down = e20 < e50;
    const seen = new Set(); let sw = [];
    for (const lb of [3, 5, 7, 10]) {
      const hs = [], ls = [];
      for (let i = lb; i < n - lb; i++) {
        let ih = true, il = true;
        for (let j = i - lb; j <= i + lb; j++) { if (j === i) continue; if (B[i].h < B[j].h) ih = false; if (B[i].l > B[j].l) il = false; }
        if (ih) hs.push({ idx: i, type: 'H', price: B[i].h }); if (il) ls.push({ idx: i, type: 'L', price: B[i].l });
      }
      for (const q of hs.concat(ls)) if (!seen.has(q.idx)) { sw.push(q); seen.add(q.idx); }
    }
    sw.sort((a, b) => a.idx - b.idx);
    if (sw.length < 4) return null;
    const f = [sw[0]];                                        // se descartan los giros muy pequeños (< 0.3 %)
    for (const q of sw.slice(1)) {
      const last = f[f.length - 1];
      if (Math.abs(q.price - last.price) / last.price * 100 >= o.minSwing) f.push(q);
      else if ((q.type === 'H' && q.price > last.price) || (q.type === 'L' && q.price < last.price)) f[f.length - 1] = q;
    }
    if (f.length < 4) return null;
    let vAvg = 0; for (let i = Math.max(0, n - 21); i < n - 1; i++) vAvg += B[i].v; vAvg /= Math.max(1, Math.min(20, n - 1));
    const spike = vAvg > 0 && B[n - 1].v > vAvg * 1.5;       // pico de volumen real (el original usaba el movimiento del precio)
    let best = null;
    for (let i = Math.max(0, f.length - 60); i < f.length - 3; i++) {
      const [X, A, Bq, C] = [f[i], f[i + 1], f[i + 2], f[i + 3]];
      if (X.type === A.type || A.type === Bq.type || Bq.type === C.type) continue;
      const xa = Math.abs(A.price - X.price), ab = Math.abs(Bq.price - A.price), bc = Math.abs(C.price - Bq.price);
      if (!xa || !ab || !bc) continue;
      for (const name of Object.keys(PAT)) {
        const r = PAT[name], abxa = ab / xa, bcab = bc / ab;
        if (!inR(abxa, r.ab_xa) || !inR(bcab, r.bc_ab)) continue;
        // Geometría estándar: si XA sube el patrón es alcista y termina en un mínimo (D < C); si baja, es bajista y termina en un máximo.
        // D se mide desde A (retroceso o extensión de XA). El script original lo medía desde X, y dejaba D del lado equivocado.
        const bull = A.price > X.price;
        if (bull ? !(Bq.price < A.price && C.price > Bq.price) : !(Bq.price > A.price && C.price < Bq.price)) continue;
        const xd = (r.xd_xa[0] + r.xd_xa[1]) / 2, d = bull ? A.price - xa * xd : A.price + xa * xd;
        if (bull ? !(d < C.price) : !(d > C.price)) continue;
        const cdbc = Math.abs(d - C.price) / bc;
        if (!inR(cdbc, r.cd_bc, [0.6, 1.4])) continue;
        if (bull ? !down : !up) continue;                      // son patrones de giro: se exige tendencia contraria
        const dist = Math.abs(cur - d) / cur * 100; if (dist > o.maxDist) continue;
        const rsiOk = bull ? rsiLast < 35 : rsiLast > 65;
        const strength = dist <= 3 || rsiOk || spike ? 'STRONG' : 'WATCH';
        const sl = bull ? d * 0.995 : d * 1.005, tp1 = d + (A.price - d) * 0.382, tp2 = d + (A.price - d) * 0.618, rr = Math.abs(tp1 - d) / Math.abs(d - sl);   // objetivos: 38.2 % y 61.8 % del tramo A-D
        if (!(rr >= o.minRR)) continue;
        if (!best || dist < best.dist) best = { name, dir: bull ? 'BUY' : 'SELL', strength, d, sl, tp1, tp2, rr, dist, rsi: rsiLast, spike,
          x: { i: X.idx, p: X.price }, a: { i: A.idx, p: A.price }, b: { i: Bq.idx, p: Bq.price }, c: { i: C.idx, p: C.price }, ratios: { abxa, bcab, cdbc } };
      }
    }
    return best;
  }
  // ---- Estrategias de los scripts de oro (Pine): señales + simulación histórica (backtest) con stop/objetivo por ATR
  const atrArr = (B, n) => rma(B.map((b, i) => i ? Math.max(b.h - b.l, Math.abs(b.h - B[i - 1].c), Math.abs(b.l - B[i - 1].c)) : b.h - b.l), n);
  const hourOf = b => (b.t == null ? 12 : new Date((b.t > 1e11 ? b.t / 1000 : b.t) * 1000).getUTCHours());
  const STR = { cruce: 'Cruce EMA 9/21 + ATR', sesion: 'Cruce EMA 9/21 + sesión 8-17 UTC', rsi: 'RSI en tendencia (EMA 200)' };
  const SDEF = { fast: 9, slow: 21, atr: 14, sl: 2, tp: 3, s0: 8, s1: 17, trend: 200, rsiLen: 14, rsiLvl: 40, cost: 0.05 };
  function strat(name, B, o) {            // señales en el cierre de la vela i: {i, dir: 1 compra / -1 venta, atr}
    o = Object.assign({}, SDEF, o);
    const c = B.map(b => b.c), n = B.length, at = atrArr(B, o.atr), sig = [];
    if (name === 'rsi') {                  // solo compras: precio sobre la EMA 200 y el RSI vuelve a subir de 40
      const e = ema(c, o.trend), r = rsi(c, o.rsiLen);
      for (let i = 1; i < n; i++) if (fin(at[i]) && fin(r[i - 1]) && c[i] > e[i] && r[i] > o.rsiLvl && r[i - 1] <= o.rsiLvl) sig.push({ i, dir: 1, atr: at[i] });
    } else {                               // cruce de medias (con filtro de sesión en 'sesion')
      const f = ema(c, o.fast), sl = ema(c, o.slow);
      for (let i = o.slow; i < n; i++) {
        if (!fin(at[i])) continue;
        const up = f[i] > sl[i] && f[i - 1] <= sl[i - 1], dn = f[i] < sl[i] && f[i - 1] >= sl[i - 1];
        if (!up && !dn) continue;
        if (name === 'sesion') { const h = hourOf(B[i]); if (h < o.s0 || h >= o.s1) continue; }
        sig.push({ i, dir: up ? 1 : -1, atr: at[i] });
      }
    }
    return sig;
  }
  // Entrada en la apertura de la vela siguiente; stop y objetivo = ATR de la señal x múltiplo; un solo trade a la vez;
  // si una vela toca stop y objetivo a la vez se asume el stop (lo más prudente); 'sesion' cierra al terminar la sesión.
  function backtest(B, sig, name, o) {
    o = Object.assign({}, SDEF, o);
    const trades = []; let busy = -1;
    for (const g of sig) {
      const e = g.i + 1; if (e >= B.length || e <= busy) continue;
      const px = B[e].o, risk = g.atr * o.sl, sl = px - g.dir * risk, tp = px + g.dir * g.atr * o.tp;
      let ex = B[B.length - 1].c, xi = B.length - 1, open = true;
      for (let j = e; j < B.length; j++) {
        const b = B[j];
        if (g.dir > 0 ? b.l <= sl : b.h >= sl) { ex = sl; xi = j; open = false; break; }
        if (g.dir > 0 ? b.h >= tp : b.l <= tp) { ex = tp; xi = j; open = false; break; }
        if (name === 'sesion' && hourOf(b) >= o.s1) { ex = b.c; xi = j; open = false; break; }
      }
      trades.push({ i: e, x: xi, dir: g.dir, px, sl, tp, ex, open, r: ((ex - px) * g.dir - px * o.cost / 100) / risk });
      busy = xi;
    }
    const done = trades.filter(t => !t.open), wins = done.filter(t => t.r > 0);
    let sw = 0, sL = 0, eq = 0, pk = 0, dd = 0;
    for (const t of done) { if (t.r > 0) sw += t.r; else sL += -t.r; eq += t.r; pk = Math.max(pk, eq); dd = Math.max(dd, pk - eq); }
    return { trades, stats: { n: done.length, wr: done.length ? wins.length / done.length * 100 : 0, exp: done.length ? eq / done.length : 0, pf: sL ? sw / sL : (sw ? Infinity : 0), total: eq, dd } };
  }
  const compare = (B, o) => Object.keys(STR).map(k => ({ name: k, label: STR[k], ...backtest(B, strat(k, B, o), k, o).stats }));
  const api = { strat, backtest, compare, STR, atrArr, multiOsc, harmonics, sma, ema, rma, rsi, rsiState, macd, stochRsi, calc, divAt, divAll, engulf, NAMES };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Ind = api;
})(typeof window !== 'undefined' ? window : this);
