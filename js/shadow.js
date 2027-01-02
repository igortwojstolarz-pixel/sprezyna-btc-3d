// Duchy: co stałoby się po wybiciu, w które bot nie wszedł. To pomiar na żywo, do przodu, a nie backtest.
// „reject" to odmowa po ocenie, liczona tymi samymi zasadami wyjścia co prawdziwa pozycja.
// „fake" to fałszywe wybicie, liczone tak, jakby ktoś wszedł od razu, bez czekania na zamknięcie świecy.
// „weak" to wybicie z zakresu za słabego na konsolidację, które zaliczyło wszystkie testy. Zasady wyjścia jak w prawdziwej pozycji.
import { BAR, CFG, MIN, maxHold } from './detector.js';
import { dur } from './format.js';

export const WHY = { flow: 'Order flow przeczy', oi: 'Open interest nie rośnie', liq: 'Słaba płynność', score: 'Za niska ocena', close: 'Zamknięcie za blisko krawędzi', fee: 'Prowizja zjada zysk', macro: 'Publikacja makro', data: 'Brak danych' };
// Czego zabrakło słabszemu zakresowi.
export const WEAK = { points: `Ocena zakresu poniżej ${CFG.rangeScore * 100}`, touch: 'Za mało dotknięć krawędzi' };

export const openShadow = (kind, plan, t, extra = {}) => ({ kind, tf: MIN, dir: plan.dir, entry: plan.entry, sl: plan.sl, sl0: plan.sl, tp: plan.tp, wide: plan.wide, risk: plan.risk, cost: plan.cost, t, checked: t,
  be: false, r: null, exit: null, t1: null, reason: null, best: 0, worst: 0, done: false, ...extra });

// Wynik w jednostkach ryzyka po prowizji, ta sama definicja co w journalu transakcji.
export const netR = (s, price) => (s.dir * (price - s.entry) - (s.entry + price) * CFG.fee) / (s.risk + s.cost);

function resolve(s, price, t, reason) { s.r = netR(s, price); s.exit = price; s.t1 = t; s.reason = reason; return true; }

// k: { t, h, l, c }. Pojedyncza cena to świeca z h = l = c. Zwraca true, gdy wynik właśnie zapadł.
export function stepShadow(s, k) {
  if (s.done) return false;
  const hi = s.dir > 0 ? k.h - s.entry : s.entry - k.l, lo = s.dir > 0 ? k.l - s.entry : s.entry - k.h, over = k.t - s.t >= maxHold(s);
  let hit = false; s.checked = k.t;
  s.best = Math.max(s.best, hi / s.risk); s.worst = Math.min(s.worst, lo / s.risk); // cały czas śledzenia, także po wyjściu
  if (s.r == null) {
    if (s.dir > 0 ? k.l <= s.sl : k.h >= s.sl) hit = resolve(s, s.dir > 0 ? Math.min(s.sl, k.h) : Math.max(s.sl, k.l), k.t, s.be ? 'stop na zero' : 'stop loss');
    else if (hi >= s.dir * (s.tp - s.entry)) hit = resolve(s, s.tp, k.t, 'cel osiągnięty');
    else if (over) hit = resolve(s, k.c, k.t, `minęło ${dur(maxHold(s))}`);
    else if (!s.be && hi >= s.risk) { s.be = true; s.sl = s.entry + s.dir * s.cost; }
  }
  if (over) s.done = true;
  return hit;
}
// Dawne zasady: prawdziwy powrót do zakresu kończył pozycję, więc kończy też ducha, oprócz pułapki. v to ocena z retestCheck.
// Duch ze stopem za strefą (`wide`) przeczekuje powrót tak samo jak pozycja.
export function barShadow(s, k, v) {
  if (s.kind === 'fake' || s.wide || s.r != null) return false; if (v) s.rt = { verdict: v.verdict, inside: v.inside };
  return (v ? v.verdict === 'back' : s.dir * (k.c - s.edge) < 0) ? resolve(s, k.c, k.t + BAR, 'prawdziwy powrót do zakresu') : false;
}

const group = list => ({ n: list.length, avg: list.length ? list.reduce((a, s) => a + s.r, 0) / list.length : 0, wins: list.filter(s => s.r > 0).length });
export function shadowStats(shadows) {
  const ok = shadows.filter(s => s.r != null), rej = ok.filter(s => s.kind === 'reject'), weak = ok.filter(s => s.kind === 'weak'), band = (a, b) => s => s.zone.score >= a && s.zone.score < b;
  return { reject: group(rej), fake: group(ok.filter(s => s.kind === 'fake')), weak: group(weak), open: shadows.length - ok.length,
    bands: [['Ocena od 65 do 74', band(65, 75)], ['Ocena od 55 do 64', band(55, 65)], ['Za mało dotknięć, każda ocena', s => s.why.includes('touch')]].map(([name, f]) => ({ name, ...group(weak.filter(f)) })).filter(x => x.n),
    why: Object.entries(WHY).map(([id, name]) => ({ id, name, ...group(rej.filter(s => s.why.includes(id))) })).filter(x => x.n).sort((a, b) => b.n - a.n) };
}
// Czy test odróżnia dobre wybicia od złych: średni wynik, gdy go zaliczono i gdy nie. Transakcje i odmowy razem.
export function testPower(trades, shadows) {
  const all = [...trades, ...shadows.filter(s => s.kind === 'reject' && s.r != null)], names = [...new Set(all.flatMap(x => (x.tests ?? []).map(t => t.name)))];
  return names.map(name => {
    const pick = f => group(all.filter(x => { const t = x.tests?.find(y => y.name === name); return t && t.s != null && f(t.s); }));
    return { name, pass: pick(s => s >= 0.6), fail: pick(s => s < 0.6) };
  });
}
