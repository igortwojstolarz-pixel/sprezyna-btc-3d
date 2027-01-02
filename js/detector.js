// Czysta logika: wskaźniki, wykrywanie konsolidacji, testy wybicia, plan pozycji.
// Bez sieci i bez DOM, żeby dało się to sprawdzić w tests.html.

// Interwał świec w minutach. Progi `oiRange` i `deltaFull` w CFG zależą od niego, reszta liczy się sama.
export const MIN = 15, BAR = MIN * 60000, TF = MIN < 60 ? `${MIN}m` : `${MIN / 60}h`, H1 = Math.max(1, Math.round(60 / MIN));

export const CFG = {
  minBars: 12,          // 3 godziny
  maxBars: 72,          // 18 godzin
  rangeScore: 0.75,     // od tylu punktów uznajemy konsolidację
  keepScore: 0.55,      // poniżej tylu przestajemy ją uznawać (histereza)
  breakBuffer: 0.15,    // wyjście poza krawędź liczone w ATR
  passScore: 62,        // próg testu wybicia
  maxWaitBars: 3,       // tyle świec czekamy na potwierdzenie
  timeStopBars: 18,     // 4,5 godziny
  cooldownBars: 3,
  retestNear: 0.15,     // tak blisko krawędzi (w ATR) zaczyna się retest
  returnDeep: 0.35,     // zamknięcie tak głęboko w zakresie to już powrót, bez dyskusji
  holdScore: 50,        // tyle punktów obrony krawędzi trzeba mieć
  retestBars: 2,        // tyle świec dłużej czeka bot, gdy trwa retest
  maxCost: 0.27,        // prowizja może zabrać najwyżej tyle drogi do celu
  targetR: 2.2,         // cel: tyle razy droga od wejścia do 35% głębokości strefy
  fee: 0.0005,          // taker 0,05% na stronę
  riskPct: 0.5,         // % konta na pozycję
  maxLeverage: 5,
  // Zmierzone na rynku: w 15 min open interest zmienia się ok. 2 razy mocniej niż w 5 min, a przewaga w delcie jest o ok. 1/4 mniejsza.
  oiRange: [-0.1, 0.3], // zmiana OI w %: od 0 do pełnych punktów
  deltaFull: 0.15,      // przewaga w delcie (kontrakty i spot) na pełne punkty
  minFlow: 1 / 3,       // tyle punktów za order flow trzeba mieć, żeby wejść
  maxSpread: 0.0001,    // 0,01% ceny, zwykle jest ok. 50 razy węziej
  minDepth: 0.35,       // głębokość arkusza względem mediany z ostatniej godziny
  macroBefore: 15 * 60000,
  macroAfter: 15 * 60000,
};

// Najdłuższy czas pozycji i śledzenia ducha. Wpisy bez `tf` pochodzą z czasów świec 5 min.
export const tfOf = x => x.tf ?? 5, maxHold = x => CFG.timeStopBars * tfOf(x) * 60000;

export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
// liniowo: from → 0, to → 1 (działa też malejąco)
export const lin = (x, from, to) => clamp((x - from) / (to - from));
export const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;

export function quantile(arr, q) {
  const a = [...arr].sort((x, y) => x - y);
  const p = (a.length - 1) * q, i = Math.floor(p);
  return a[i] + (a[Math.min(i + 1, a.length - 1)] - a[i]) * (p - i);
}

export const delta = c => 2 * c.tb - c.v;

// Serie wskaźników, wszystkie przyczynowe (wartość i zależy tylko od świec ≤ i).
export function indicators(c) {
  const n = c.length, tr = new Array(n), atr = new Array(n), adx = new Array(n);
  const bbw = new Array(n), squeeze = new Array(n);
  let a = 0, pdm = 0, mdm = 0, trs = 0, dxs = 0;
  const P = 14;
  for (let i = 0; i < n; i++) {
    const p = c[i - 1];
    tr[i] = p ? Math.max(c[i].h - c[i].l, Math.abs(c[i].h - p.c), Math.abs(c[i].l - p.c)) : c[i].h - c[i].l;
    a = i < P ? (a * i + tr[i]) / (i + 1) : (a * (P - 1) + tr[i]) / P;
    atr[i] = a;
    const up = p ? c[i].h - p.h : 0, dn = p ? p.l - c[i].l : 0;
    const k = (P - 1) / P;
    pdm = pdm * k + (up > dn && up > 0 ? up : 0);
    mdm = mdm * k + (dn > up && dn > 0 ? dn : 0);
    trs = trs * k + tr[i];
    const pdi = trs ? pdm / trs : 0, mdi = trs ? mdm / trs : 0;
    const dx = pdi + mdi ? 100 * Math.abs(pdi - mdi) / (pdi + mdi) : 0;
    dxs = i < P ? (dxs * i + dx) / (i + 1) : (dxs * (P - 1) + dx) / P;
    adx[i] = dxs;
    if (i >= 19) {
      const w = c.slice(i - 19, i + 1).map(x => x.c), m = mean(w);
      const sd = Math.sqrt(mean(w.map(x => (x - m) ** 2)));
      bbw[i] = 4 * sd / m;
      squeeze[i] = 2 * sd < 1.5 * mean(tr.slice(i - 19, i + 1)); // Bollinger wewnątrz Keltnera
    } else { bbw[i] = NaN; squeeze[i] = false; }
  }
  return { tr, atr, adx, bbw, squeeze };
}

// Liczy osobne podejścia do krawędzi: dotknięcie, a potem wyraźne odejście.
function touches(c, i0, i1, level, width, side) {
  const out = []; let armed = true;
  for (let i = i0; i <= i1; i++) {
    const ext = side > 0 ? c[i].h : c[i].l;
    const dist = side > 0 ? level - ext : ext - level;
    if (armed && dist <= 0.15 * width) { out.push(i); armed = false; }
    else if (!armed && dist > 0.4 * width) armed = true;
  }
  return out;
}

function measure(c, ind, i0, i1) {
  const n = i1 - i0 + 1, w = c.slice(i0, i1 + 1);
  const top = quantile(w.map(x => x.h), 0.95), bottom = quantile(w.map(x => x.l), 0.05);
  const width = top - bottom, atr = ind.atr[i1];
  if (!(width > 0)) return null;
  const buf = CFG.breakBuffer * atr;
  const inside = w.filter(x => x.c <= top + buf && x.c >= bottom - buf).length / n;
  const last = c[i1].c;

  let sumTR = 0, path = 0;
  for (let i = i0; i <= i1; i++) { sumTR += ind.tr[i]; if (i > i0) path += Math.abs(c[i].c - c[i - 1].c); }
  const hh = Math.max(...w.map(x => x.h)), ll = Math.min(...w.map(x => x.l));
  const chop = 100 * Math.log10(sumTR / (hh - ll)) / Math.log10(n);
  const er = path ? Math.abs(last - w[0].c) / path : 1;

  const mx = (n - 1) / 2, my = mean(w.map(x => x.c));
  let sxy = 0, sxx = 0;
  w.forEach((x, i) => { sxy += (i - mx) * (x.c - my); sxx += (i - mx) ** 2; });
  const drift = (sxy / sxx) * (n - 1) / width;

  const tt = touches(c, i0, i1, top, width, 1), tb = touches(c, i0, i1, bottom, width, -1);
  const mt = Math.min(tt.length, tb.length);

  const before = ind.tr.slice(Math.max(0, i0 - 60), i0);
  const compression = before.length > 10 ? mean(ind.tr.slice(i0, i1 + 1)) / mean(before) : NaN;

  const hist = ind.bbw.slice(Math.max(0, i1 - 199), i1 + 1).filter(Number.isFinite);
  const bbPct = hist.length > 30 ? 100 * hist.filter(x => x < ind.bbw[i1]).length / hist.length : NaN;

  const criteria = [
    { id: 'chop', name: 'Choppiness Index', w: 22, s: lin(chop, 50, 64), value: chop.toFixed(0),
      why: 'Mierzy, ile rynek się nachodził w stosunku do tego, ile faktycznie przeszedł. Powyżej 61,8 to klasyczny ruch boczny, poniżej 38,2 trend.' },
    { id: 'touch', name: 'Dotknięcia krawędzi', w: 17, s: mt >= 3 ? 1 : mt === 2 ? 0.6 : 0, value: `${tt.length} góra, ${tb.length} dół`,
      why: 'Krawędź jest prawdziwa dopiero, gdy rynek kilka razy się od niej odbił. Wymagane minimum: 2 na górze i 2 na dole.' },
    { id: 'er', name: 'Efektywność ruchu', w: 16, s: lin(er, 0.35, 0.10), value: er.toFixed(2).replace('.', ','),
      why: 'Wskaźnik Kaufmana: droga w linii prostej podzielona przez całą przebytą. Blisko 0 oznacza kręcenie się w miejscu.' },
    { id: 'drift', name: 'Brak nachylenia', w: 15, s: lin(Math.abs(drift), 0.8, 0.25), value: `${drift >= 0 ? '+' : '−'}${Math.abs(drift * 100).toFixed(0)}% szer.`,
      why: 'Regresja liniowa zamknięć. Mocno nachylony zakres to kanał trendowy, a nie konsolidacja.' },
    { id: 'adx', name: 'ADX (siła trendu)', w: 12, s: lin(ind.adx[i1], 28, 16), value: ind.adx[i1].toFixed(0),
      why: 'Poniżej 20 trend praktycznie nie istnieje. Powyżej 28 ktoś wyraźnie prowadzi rynek.' },
    { id: 'comp', name: 'Kurczenie zmienności', w: 10, s: Number.isFinite(compression) ? lin(compression, 1.2, 0.7) : 0.5, value: Number.isFinite(compression) ? `${(compression * 100).toFixed(0)}% normy` : 'brak',
      why: 'Średnia świeca w zakresie kontra świece sprzed zakresu. Im mniejsza, tym bardziej ściśnięta sprężyna.' },
    { id: 'bb', name: 'Ścisk Bollingera', w: 8, s: Number.isFinite(bbPct) ? lin(bbPct, 60, 20) : 0.5, value: Number.isFinite(bbPct) ? `${bbPct.toFixed(0)}. percentyl${ind.squeeze[i1] ? ', squeeze' : ''}` : 'brak',
      why: 'Szerokość wstęg na tle ostatnich 200 świec. „Squeeze” oznacza, że wstęgi Bollingera mieszczą się w kanale Keltnera.' },
  ];
  const score = criteria.reduce((s, k) => s + k.w * k.s, 0) / 100;
  return { i0, i1, n, t0: c[i0].t, t1: c[i1].t, top, bottom, width, atr, inside, score, criteria, chop, er, drift,
    adx: ind.adx[i1], compression, bbPct, squeeze: ind.squeeze[i1], touchTop: tt.map(i => c[i].t), touchBottom: tb.map(i => c[i].t),
    lastInside: last <= top + buf && last >= bottom - buf };
}

// Szuka najlepszego okna kończącego się na świecy `end` (domyślnie ostatniej).
// `weak` to najlepszy zakres, któremu brakuje punktów albo dotknięć. Bot na nim nie gra, tylko go śledzi.
export function detectRange(c, ind, end = c.length - 1, minT = 0, threshold = CFG.rangeScore) {
  let best = null, bestRank = -1, bestAny = null, weak = null, weakRank = -1;
  for (let n = CFG.minBars; n <= CFG.maxBars; n += n < 24 ? 1 : 3) {
    const i0 = end - n + 1;
    if (i0 < 1 || c[i0].t < minT) break;
    const m = measure(c, ind, i0, end);
    if (!m) continue;
    if (!bestAny || m.score > bestAny.score) bestAny = m;
    const ok = m.score >= threshold && m.touchTop.length >= 2 && m.touchBottom.length >= 2 && m.inside >= 0.94 && m.lastInside;
    const rank = m.score + 0.12 * Math.log2(n / CFG.minBars) / Math.log2(CFG.maxBars / CFG.minBars);
    if (ok && rank > bestRank) { best = m; bestRank = rank; }
    if (!ok && rank > weakRank && m.score >= CFG.keepScore && m.inside >= 0.94 && m.lastInside) { weak = m; weakRank = rank; }
  }
  return { range: best, nearest: bestAny, weak: best ? null : weak };
}

// Wcześniejsze konsolidacje, tylko jako tło wykresu. Nie liczy żadnych wyników.
export function pastRanges(c, ind) {
  const out = []; let cur = null, minT = 0;
  for (let i = 60; i < c.length; i++) {
    if (cur) {
      const buf = CFG.breakBuffer * ind.atr[i];
      if (c[i].c > cur.top + buf || c[i].c < cur.bottom - buf) {
        out.push({ ...cur, t1: c[i - 1].t, exit: c[i].c > cur.top ? 1 : -1 });
        minT = c[i].t; cur = null;
      } else {
        const d = detectRange(c, ind, i, minT, CFG.keepScore).range;
        if (d) cur = { ...d, t0: Math.min(d.t0, cur.t0) };
      }
    } else cur = detectRange(c, ind, i, minT).range;
  }
  return out;
}

export function volumeProfile(minutes, from, to, lo, hi, bins) {
  const size = (hi - lo) / bins, v = new Float64Array(bins);
  for (const m of minutes) {
    if (m.t < from || m.t > to) continue;
    const a = clamp(Math.floor((m.l - lo) / size), 0, bins - 1), b = clamp(Math.floor((m.h - lo) / size), 0, bins - 1);
    if (m.h < lo || m.l > hi) continue;
    for (let i = a; i <= b; i++) v[i] += m.v / (b - a + 1);
  }
  const total = v.reduce((s, x) => s + x, 0);
  let poc = 0; v.forEach((x, i) => { if (x > v[poc]) poc = i; });
  let a = poc, b = poc, acc = v[poc];
  while (acc < 0.7 * total && (a > 0 || b < bins - 1)) {
    const L = a > 0 ? v[a - 1] : -1, R = b < bins - 1 ? v[b + 1] : -1;
    if (R >= L) acc += v[++b]; else acc += v[--a];
  }
  return { bins: v, size, lo, total, poc: lo + (poc + 0.5) * size, val: lo + a * size, vah: lo + (b + 1) * size };
}

// Wszystko, co da się powiedzieć o trwającej konsolidacji.
export function dossier(range, c, minutes, oiByBar, fakes) {
  const w = c.filter(x => x.t >= range.t0 && x.t <= range.t1);
  const half = Math.floor(w.length / 2);
  const prof = volumeProfile(minutes, range.t0, range.t1 + BAR, range.bottom, range.top, 24);
  const vol = w.reduce((s, x) => s + x.v, 0), d = w.reduce((s, x) => s + delta(x), 0);
  let cum = 0, lo = 0, hi = 0;
  for (const x of w) { cum += delta(x); lo = Math.min(lo, cum); hi = Math.max(hi, cum); }
  const oi0 = oiByBar.get(range.t0), oi1 = oiByBar.get(range.t1);
  const prior = c.filter(x => x.t < range.t0).slice(-w.length);
  const dPct = vol ? d / vol : 0, move = (w[w.length - 1].c - w[0].c) / range.width;
  const up = fakes.filter(f => f.dir > 0).length, down = fakes.length - up;

  // Przewaga: kto po cichu zbiera. Informacja dla widza, nie warunek wejścia.
  const signs = [];
  if (dPct < -0.03 && move > -0.25) signs.push({ dir: 1, text: 'agresywna sprzedaż nie spycha ceny, ktoś ją wchłania zleceniami limit' });
  if (dPct > 0.03 && move < 0.25) signs.push({ dir: -1, text: 'agresywne kupno nie podnosi ceny, ktoś sprzedaje w nie limitami' });
  if (down > up) signs.push({ dir: 1, text: 'dół był wybijany i odkupiony (spring w języku Wyckoffa)' });
  if (up > down) signs.push({ dir: -1, text: 'góra była wybijana i odrzucona (upthrust w języku Wyckoffa)' });
  const pocPos = prof.total ? (prof.poc - range.bottom) / range.width : 0.5;
  if (pocPos > 0.65) signs.push({ dir: 1, text: 'najwięcej obrotu przy górnej krawędzi' });
  if (pocPos < 0.35) signs.push({ dir: -1, text: 'najwięcej obrotu przy dolnej krawędzi' });

  return { minutes: range.n * MIN, vol, delta: d, deltaPct: dPct, cvdLo: lo, cvdHi: hi, poc: prof.poc, val: prof.val, vah: prof.vah,
    oiChange: oi0 && oi1 ? (oi1 / oi0 - 1) * 100 : null,
    volTrend: half ? mean(w.slice(half).map(x => x.v)) / mean(w.slice(0, half).map(x => x.v)) : 1,
    volVsPrior: prior.length ? mean(w.map(x => x.v)) / mean(prior.map(x => x.v)) : null,
    fakesUp: up, fakesDown: down, signs, lean: signs.reduce((s, x) => s + x.dir, 0) };
}

export const RETEST = { held: 'Retest obroniony', wait: 'Retest trwa', deep: 'Retest całej strefy', back: 'Prawdziwy powrót do strefy' };

/* Retest czy prawdziwy powrót: cena po wybiciu znowu jest przy krawędzi.
   x: { dir, edge, atr, candle, elapsed, avgVol, oiPct, waited }, waited = poprzednia świeca zamknęła się lekko w zakresie.
   Null, gdy świeca nie doszła do krawędzi. Punkty rosną, gdy rynek broni krawędzi. */
export function retestCheck(x) {
  const k = x.candle, d = x.dir, rng = k.h - k.l || 1e-9, depth = d * (x.edge - k.c) / x.atr, pierce = (d > 0 ? x.edge - k.l : k.h - x.edge) / x.atr;
  if (pierce < -CFG.retestNear) return null;
  const dp = k.v ? d * delta(k) / k.v : 0, rvol = x.avgVol ? k.v / (x.avgVol * Math.max(x.elapsed, 0.15)) : null, pos = d > 0 ? (k.c - k.l) / rng : (k.h - k.c) / rng, away = d * (k.c - k.o) < 0;
  const f = (v, n = 0) => Math.abs(v).toFixed(n).replace('.', ','), pc = (v, n = 0) => `${v >= 0 ? '+' : '−'}${f(v, n)}%`, us = d > 0 ? 'kupujący' : 'sprzedający', them = d > 0 ? 'sprzedający' : 'kupujący';
  const T = (id, name, w, s, value, why, bad) => ({ id, name, w, s, value, why, bad });
  const signs = [
    T('depth', 'Gdzie zamyka się świeca', 40, lin(depth, CFG.returnDeep, -0.15), `${f(depth, 2)} ATR ${depth > 0 ? 'w zakresie' : 'poza zakresem'}`,
      'Najważniejszy znak. Knot w zakresie jest w porządku, zamknięcie w zakresie już nie.', 'zamknięcie w zakresie'),
    T('flow', 'Kto naciska', 20, lin(dp, -CFG.deltaFull, 0.05), pc(dp * 100), `Delta świecy w stronę wybicia. Przy retescie nacisk słabnie i wracają ${us}. Przy prawdziwym powrocie agresywni są ${them}.`, `agresywni ${them}`),
    T('oi', 'Open interest', 15, x.oiPct == null ? null : lin(x.oiPct, -0.2, 0), x.oiPct == null ? 'brak danych' : pc(x.oiPct, 2), 'Spadek w trakcie cofnięcia oznacza, że ci, którzy weszli na wybiciu, uciekają.', 'open interest spada, pozycje z wybicia uciekają'),
    T('vol', 'Wolumen cofnięcia', 15, rvol == null ? null : away ? lin(rvol, 1.6, 0.9) : 1, rvol == null ? 'brak danych' : `${f(rvol, 1)}× średniej`, 'Zdrowe cofnięcie jest ciche. Duży obrót szkodzi tylko wtedy, gdy świeca idzie w stronę zakresu.', 'powrót na dużym wolumenie'),
    T('wick', 'Odrzucenie', 10, lin(pos, 0.25, 0.6), `${f(pos * 100)}% zasięgu`, 'Zamknięcie daleko od najgłębszego punktu znaczy, że krawędź odrzuciła cenę.', 'brak odbicia od krawędzi'),
  ];
  const have = signs.filter(s => s.s != null), hold = 100 * have.reduce((a, s) => a + s.w * s.s, 0) / have.reduce((a, s) => a + s.w, 0), inside = depth > 0;
  const deep = depth > CFG.returnDeep, verdict = deep || (inside && (x.waited || hold < CFG.holdScore)) ? 'back' : !inside && hold >= CFG.holdScore ? 'held' : 'wait';
  const worst = [...have].filter(s => s.id !== 'depth').sort((a, b) => b.w * (1 - b.s) - a.w * (1 - a.s))[0];
  return { verdict, hold, inside, signs, because: deep ? 'świeca zamknęła się głęboko w zakresie' : inside && x.waited ? 'druga świeca z rzędu zamknięta w zakresie' : worst.bad };
}

/* ctx: { dir, edge, atr, candle, elapsed (0..1), avgVol, cvdNow, cvdLo, cvdHi, oiPct, imbalance, ofi, liqShare, spot, price }
   Brak danych = null i test nie bierze udziału w ocenie. */
export function breakoutTests(x) {
  const k = x.candle, rng = k.h - k.l || 1e-9, d = x.dir;
  const pos = d > 0 ? (k.c - k.l) / rng : (k.h - k.c) / rng;
  const over = d * (k.c - x.edge) / x.atr;
  const held = x.retest?.verdict === 'held', now = k.v / (x.avgVol * Math.max(x.elapsed, 0.15)), rvol = held ? Math.max(now, x.volBest ?? 0) : now; // cichy retest jest zdrowy, więc liczy się świeca wybicia
  const dp = k.v ? d * delta(k) / k.v : 0;
  const span = x.cvdHi - x.cvdLo || 1e-9;
  const cv = d > 0 ? (x.cvdNow - x.cvdLo) / span : (x.cvdHi - x.cvdNow) / span;
  const sp = x.spot == null ? null : d * x.spot;
  const pc = (v, dig = 0) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(dig).replace('.', ',')}%`;
  const side = d > 0 ? 'kupujących' : 'sprzedających';
  const T = (id, name, w, s, value, why) => ({ id, name, w, s, value, why });
  const tests = [
    T('oi', 'Open interest rośnie', 16, x.oiPct == null ? null : lin(x.oiPct, ...CFG.oiRange), x.oiPct == null ? 'brak danych' : pc(x.oiPct, 2),
      'Nowe kontrakty oznaczają nowe pieniądze w ruchu. Gdy OI spada, to tylko zamykanie pozycji i takie wybicie często się cofa.'),
    T('close', 'Zamknięcie poza zakresem', 15, lin(over, 0.1, 0.4), `${over >= 0 ? '' : '−'}${Math.abs(over).toFixed(2).replace('.', ',')} ATR`,
      `Knot to za mało. Świeca ${MIN} min musi się zamknąć wyraźnie za krawędzią.`),
    T('vol', 'Wolumen', 14, lin(rvol, 1, 2), `${rvol.toFixed(1).replace('.', ',')}× średniej`,
      'Obrót świecy wybicia na tle średniej z konsolidacji. Bez wolumenu nikt duży w tym nie uczestniczy.'),
    T('delta', 'Delta świecy', 14, lin(dp, 0, CFG.deltaFull), pc(dp * 100),
      `Przewaga agresywnych ${side} w tej świecy (zlecenia market po obu stronach).`),
    T('cvd', 'CVD potwierdza', 10, lin(cv, 0.6, 1), cv >= 1 ? 'nowe ekstremum' : `${(clamp(cv) * 100).toFixed(0)}% zakresu`,
      'Skumulowana delta powinna wyjść poza swój zakres razem z ceną. Gdy nie wychodzi, mamy dywergencję.'),
    T('spot', 'Rynek spot', 10, sp == null ? null : lin(sp, 0, CFG.deltaFull), sp == null ? 'brak danych' : pc(sp * 100),
      `Przewaga agresywnych ${side} w tej samej świecy na rynku spot. Gdy spot nie potwierdza, ruch opiera się na dźwigni.`),
    T('body', 'Jakość świecy', 8, lin(pos, 0.5, 0.85), `${(pos * 100).toFixed(0)}% zasięgu`,
      'Zamknięcie blisko ekstremum. Długi knot w stronę wybicia to odrzucenie.'),
    T('ofi', 'Napływ zleceń (OFI)', 7, x.ofi == null ? null : lin(d * x.ofi, -0.02, 0.1), x.ofi == null ? 'brak danych' : pc(d * x.ofi * 100),
      'Order Flow Imbalance z najlepszych ofert, ostatnia minuta (metoda: Cont, Kukanov, Stoikov).'),
    T('book', 'Arkusz zleceń', 6, x.imbalance == null ? null : lin(d * x.imbalance, -0.2, 0.2), x.imbalance == null ? 'brak danych' : pc(d * x.imbalance * 100),
      'Przewaga zleceń limit po stronie wybicia w odległości do 0,25% od ceny. Mała waga, bo takie zlecenia można wycofać.'),
    T('dist', 'Nie gonimy ceny', 6, lin(d * (x.price - x.edge) / x.atr, 2.2, 1.2), `${(d * (x.price - x.edge) / x.atr).toFixed(1).replace('.', ',')} ATR od krawędzi`,
      'Im dalej od krawędzi, tym dalszy stop i gorsze wejście.'),
    T('liq', 'To nie same likwidacje', 4, x.liqShare == null ? null : lin(x.liqShare, 0.15, 0.03), x.liqShare == null ? 'brak danych' : `${(x.liqShare * 100).toFixed(1).replace('.', ',')}% obrotu`,
      'Ruch napędzany likwidacjami gaśnie, gdy skończą się pozycje do zlikwidowania.'),
  ];
  if (x.retest) tests.push(T('retest', 'Retest krawędzi', 12, held ? lin(x.retest.hold, 40, 75) : 0, `${{ held: 'obroniony', wait: 'trwa', back: 'powrót do strefy' }[x.retest.verdict]}, ${x.retest.hold.toFixed(0)}/100`,
    'Pojawia się tylko, gdy cena po wybiciu wróciła do krawędzi. Obroniona krawędź wzmacnia wybicie.'));
  const have = tests.filter(t => t.s != null), W = have.reduce((s, t) => s + t.w, 0);
  // Warunki, których wysoka ocena reszty nie może nadrobić.
  const against = [], fl = have.filter(t => ['delta', 'cvd', 'ofi'].includes(t.id)), fw = fl.reduce((s, t) => s + t.w, 0), flow = fw ? fl.reduce((s, t) => s + t.w * t.s, 0) / fw : 0;
  if (dp <= 0) against.push({ id: 'flow', text: `order flow przeczy wybiciu: w tej świecy nie ma przewagi agresywnych ${side}` });
  else if (flow < CFG.minFlow) against.push({ id: 'flow', text: `order flow jest za słaby: ${Math.round(flow * 100)}% punktów na wymagane ${Math.round(CFG.minFlow * 100)}%` });
  if (x.oiPct == null) against.push({ id: 'oi', text: 'nie wiadomo, czy open interest rośnie' });
  else if (x.oiPct <= 0) against.push({ id: 'oi', text: `open interest nie rośnie (${pc(x.oiPct, 2)})` });
  return { tests, against, flow, rvol: now, coverage: W / tests.reduce((s, t) => s + t.w, 0) * 100, score: W ? have.reduce((s, t) => s + t.w * t.s, 0) / W * 100 : 0, over };
}

// Stop leży za drugą krawędzią, tam, gdzie bot uznałby wyjście w przeciwną stronę. Retest może więc objąć całą strefę.
// Cel nie rośnie razem ze stopem, dlatego zysk bywa mniejszy od ryzyka. `wide` odróżnia te pozycje od dawnych, ze stopem w strefie.
export function tradePlan(dir, entry, range, atr, equity, cfg = CFG) {
  const edge = dir > 0 ? range.top : range.bottom, far = dir > 0 ? range.bottom : range.top;
  const sl = far - dir * (CFG.breakBuffer * atr), risk = dir * (entry - sl);
  const target = Math.max(range.width, cfg.targetR * Math.max(dir * (entry - edge) + 0.35 * range.width, atr));
  const cost = 2 * cfg.fee * entry;
  const netRR = (target - cost) / (risk + cost);
  const riskUsd = equity * cfg.riskPct / 100;
  const qty = Math.min(riskUsd / (risk + cost), equity * cfg.maxLeverage / entry);
  return { dir, entry, wide: true, sl, tp: entry + dir * target, risk, target, cost, netRR, qty };
}
