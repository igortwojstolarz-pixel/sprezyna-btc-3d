// Mapa likwidacji. Główne źródło: model BingX (data/liq.json, pobiera go tools/liq.py).
// Zapasowo własny szacunek, bo cen likwidacji cudzych pozycji nikt nie podaje wprost:
// przyrost open interest = nowe longi i tyle samo nowych shortów, otwarte mniej więcej po cenie tej świecy.
// Rozkład dźwigni jest założeniem. Poziomy, przez które cena już przeszła, znikają.
export const LEVERAGE = [[10, 0.2], [25, 0.3], [50, 0.3], [100, 0.2]]; // [dźwignia, udział]
export const MMR = 0.004; // depozyt utrzymania, najniższy próg dla BTCUSDT

export const liqPrice = (entry, lev, long) => long ? entry * (1 - 1 / lev + MMR) : entry * (1 + 1 / lev - MMR);

/* bars: [{ h, l, c, oi }] od najstarszej, oi na koniec świecy albo null */
export function liquidationMap(bars, price) {
  const step = Math.max(1, Math.round(price * 0.001 / 10) * 10), longs = new Map(), shorts = new Map();
  let prev = null;
  for (const b of bars) {
    for (const k of longs.keys()) if ((k + 0.5) * step >= b.l) longs.delete(k);
    for (const k of shorts.keys()) if ((k + 0.5) * step <= b.h) shorts.delete(k);
    if (b.oi == null) continue;
    if (prev) {
      const d = b.oi - prev;
      if (d < 0) for (const m of [longs, shorts]) for (const [k, q] of m) m.set(k, q * (1 + d / prev)); // zamknięcia ubywają wszędzie po równo
      else if (d > 0) {
        const entry = (b.h + b.l + b.c) / 3;
        for (const [lev, share] of LEVERAGE) for (const [m, long] of [[longs, true], [shorts, false]]) {
          const k = Math.floor(liqPrice(entry, lev, long) / step); m.set(k, (m.get(k) || 0) + d * share);
        }
      }
    }
    prev = b.oi;
  }
  const pts = m => [...m].map(([k, q]) => ({ price: (k + 0.5) * step, size: q * (k + 0.5) * step }));
  return build([...pts(longs), ...pts(shorts)], price, step, 'estimate');
}

// Punkty BingX: [cena, intensywność modelu]. To siła względna, nie kwota.
export function bingxMap(data, price) {
  const step = Math.max(1, Math.round(price * 0.001 / 10) * 10), bins = new Map();
  for (const [p, v] of data.points) { const k = Math.floor(p / step); bins.set(k, (bins.get(k) || 0) + v); }
  return { ...build([...bins].map(([k, size]) => ({ price: (k + 0.5) * step, size })), price, step, 'bingx'), updated: data.updated };
}

export const FRESH = 45 * 60000;
export const usable = (data, now) => data?.status === 'ok' && data.points.length > 5 && now - data.updated < FRESH;

function build(points, price, step, source) {
  const longs = points.filter(x => x.price < price && x.size > 0), shorts = points.filter(x => x.price > price && x.size > 0);
  const near = [...longs, ...shorts].filter(x => Math.abs(x.price / price - 1) < 0.05);
  const up = clusters(shorts, price, step), down = clusters(longs, price, step);
  return { step, source, longs, shorts, up, down, max: Math.max(1e-9, ...near.map(x => x.size)), top: Math.max(1e-9, ...up.map(x => x.size), ...down.map(x => x.size)) };
}

// Skupiska: suma trzech sąsiednich przedziałów. „Najbliższe największe” = wielkość ważona odległością.
function clusters(list, price, step, n = 3) {
  const at = new Map(list.map(x => [Math.round(x.price / step - 0.5), x.size])), all = [];
  for (const k of at.keys()) {
    const size = (at.get(k - 1) || 0) + at.get(k) + (at.get(k + 1) || 0), p = (k + 0.5) * step, dist = p / price - 1;
    all.push({ k, price: p, size, dist, rank: size * Math.exp(-Math.abs(dist) / 0.02) });
  }
  all.sort((a, b) => b.rank - a.rank); const out = [];
  for (const x of all) { if (out.length >= n) break; if (out.every(o => Math.abs(o.k - x.k) > 2)) out.push(x); }
  return out; // out[0] to najważniejsze skupisko po tej stronie
}
