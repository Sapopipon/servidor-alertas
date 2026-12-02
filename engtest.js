'use strict';
// Diagnóstico de velas envolventes: node engtest.js [1m|5m|15m|1h|4h|1d]
// Muestra cuántas señales habría dado cada moneda y cómo está configurado cada usuario.
const fs = require('fs'), path = require('path');
const DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const SYMS = (process.env.SYMBOLS || 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,DOGEUSDT,ADAUSDT,LINKUSDT,PAXGUSDT').split(',');
const tf = process.argv[2] || '15m';
const MIN = { '7m': 7, '11m': 11 };   // se arman juntando velas de 1 minuto

function engulf(k, i) {            // misma regla que el servidor y la página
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
const when = t => new Date(t).toLocaleString('es-PY', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

(async () => {
  console.log(`\n== Usuarios (cómo tienen configurados los avisos) ==`);
  try {
    const st = JSON.parse(fs.readFileSync(path.join(DIR, 'state.json'), 'utf8'));
    const names = Object.keys(st);
    if (!names.length) console.log('  (ningún usuario ha entrado todavía)');
    for (const u of names) {
      const e = st[u].eng, n = (st[u].subs || []).length;
      console.log(`  ${u}: envolventes ${e && e.on ? 'ACTIVADO en ' + e.tfs.join(', ') : 'desactivado'} · dispositivos con notificaciones: ${n}${n ? '' : '  <-- sin dispositivos: no puede recibir avisos'}`);
    }
  } catch (e) { console.log('  No se pudo leer state.json:', e.message); }

  console.log(`\n== Señales en las últimas velas de ${tf} (solo velas cerradas) ==`);
  let total = 0;
  for (const sy of SYMS) {
    try {
      const r = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${sy}&interval=${MIN[tf] ? '1m' : tf}&limit=${MIN[tf] ? 1000 : 500}`);
      if (!r.ok) { console.log(`  ${sy.padEnd(9)} error ${r.status}`); continue; }
      let rows = (await r.json()).map(x => ({ t: x[0], o: +x[1], c: +x[4] }));
      if (MIN[tf]) {
        const ms = MIN[tf] * 60e3, g = [];
        for (const x of rows) { const b = Math.floor(x.t / ms) * ms, L = g[g.length - 1]; if (L && L.t === b) L.c = x.c; else g.push({ t: b, o: x.o, c: x.c }); }
        rows = g.slice(1);                                // la primera puede estar incompleta
      }
      const hits = [];
      for (let i = 12; i < rows.length - 1; i++) { const d = engulf(rows, i); if (d) hits.push([rows[i].t, d]); }
      total += hits.length;
      const last = hits.slice(-2).map(h => `${h[1] === 'up' ? '▲' : '▼'} ${when(h[0])}`).join(' · ');
      console.log(`  ${sy.padEnd(9)} ${String(hits.length).padStart(3)} en ${rows.length - 1} velas${last ? '   últimas: ' + last : ''}`);
    } catch (e) { console.log(`  ${sy.padEnd(9)} error: ${e.message}`); }
  }
  console.log(`\n  Total: ${total} señales.`);
  console.log('  Si aquí salen señales pero no te llegan avisos, el problema es la entrega (permiso, dispositivo o activación),');
  console.log('  no la detección. Si casi no hay señales, es normal: las envolventes son poco frecuentes.\n');
})();
