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
  const api = { sma, ema, rma, rsi, rsiState, macd, stochRsi, calc, divAt, divAll, engulf, NAMES };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Ind = api;
})(typeof window !== 'undefined' ? window : this);
