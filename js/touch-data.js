// Touch E: dane i opisy. Zasady i konto liczy bot na serwerze, strona tylko czyta jego stan i dokłada cenę na żywo z Bitget.
import { num, px, usd, pct, dur } from './format.js';

export const HOUR = 3600000;
const REST = 'https://api.bitget.com/api/v2/mix/market/candles?symbol=BTCUSDT&productType=USDT-FUTURES&granularity=1H&limit=200';
const COPY = 'https://raw.githubusercontent.com/igortwojstolarz-pixel/bot-tradingowy/swingbot-data/panel.json';
const SHOW = ['wejście', 'zamknięta', 'przegapione', 'pominięte_miejsce', 'pominięte_zamknięcie', 'błąd', 'm1_błąd', 'rozgrzewka', 'reset_konta'];

const row = r => ({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] });
export const utc = s => Date.parse(`${s.replace(' ', 'T')}Z`); // czasy w dzienniku bota są w UTC
export const side = d => (d > 0 ? 'Long' : 'Short');
// Strefa z serwera: [typ, dół, góra, interwał, czas powstania, absorpcja, czy już dotknięta].
export const zone = z => ({ g: z[0] === 'G', bot: +z[1], top: +z[2], tf: String(z[3]).toUpperCase(), t: +z[4], ab: +z[5], hit: z[6] ?? null });

// Wolumen świecy podzielony przez średnią z 20 poprzednich. Od 2 w górę świeca może utworzyć strefę.
export function relVolume(c, n = 20) {
  let s = 0;
  return c.map((x, i) => { const r = i >= n && s > 0 ? x.v / (s / n) : null; s += x.v; if (i >= n) s -= c[i - n].v; return r; });
}
// Wynik otwartej pozycji po kosztach wejścia i wyjścia, bez funding.
export function pnl(p, price, fee = 0) {
  const r = p.d * (price - p.entry) / Math.abs(p.entry - p.stop0);
  return { r, usd: r * p.risk_usdt - fee * p.margin * p.lev };
}
// Dziennik nie zapisuje ceny wyjścia, ale wynika ona z wejścia, stopa i wyniku w R przed kosztami.
export function closed(t) {
  const d = t.kierunek === 'long' ? 1 : -1, e = +t.cena_wejscia;
  return { d, t0: t.t_in, t1: t.t_out, entry: e, exit: e + d * t.wynik_R_brutto * Math.abs(e - t.stop0), usd: +t.wynik_usdt, r: +t.wynik_R_netto, why: why(t.rodzaj), eq: +t.konto };
}
export const why = k => ({ stop: 'Stop', tp2: 'Cel', strefa: 'Przeciwna strefa', czas: 'Limit czasu', nadzorca: 'Nadzorca' }[k] ?? String(k));

// Najbliższa strefa nad i pod ceną. Strefa, w której cena właśnie jest, trafia do `in`.
export function nearest(zones, price) {
  const up = zones.filter(z => !z.g && z.bot > price).sort((a, b) => a.bot - b.bot)[0], down = zones.filter(z => z.g && z.top < price).sort((a, b) => b.top - a.top)[0];
  return { up, down, in: zones.filter(z => price >= z.bot && price <= z.top) };
}
const where = (z, price) => { const e = z.g ? z.top : z.bot; return `${px(z.bot)}–${px(z.top)}, ${num(Math.abs(e / price - 1) * 100, 1)}% ${z.g ? 'niżej' : 'wyżej'}`; };

export function story(d, zones, price) {
  const p = d.bot.position, n = nearest(zones, price);
  if (p) {
    const r = pnl(p, price, d.fee), far = x => pct((x / price - 1) * 100);
    return [`${side(p.d)} otwarty, ${usd(r.usd)}`, `Wejście po ${px(p.entry)}. Zamknie go stop ${px(p.stop)} (${far(p.stop)} od ceny), cel ${px(p.tp2)} (${far(p.tp2)}) albo dotknięcie dowolnej strefy ${p.d > 0 ? 'podaży' : 'popytu'}. Na przeciwnej strefie bot próbuje od razu odwrócić pozycję.`];
  }
  if (d.pending) return ['Liczę nowe strefy', `Zostało do policzenia: ${d.pending}. Do tego czasu bot nie otwiera pozycji.`];
  const part = [n.down ? `Popyt do longa: ${where(n.down, price)}${n.down.hit ? ' (już dotknięty)' : ''}.` : 'Pod ceną nie ma ważnej strefy popytu.', n.up ? `Podaż do shorta: ${where(n.up, price)}${n.up.hit ? ' (już dotknięta)' : ''}.` : 'Nad ceną nie ma ważnej strefy podaży.'];
  return ['Czekam na dotknięcie strefy', `${part.join(' ')} Nowe wejście daje tylko pierwsze dotknięcie.`];
}

// Wpisy dziennika bota po ludzku.
export function event(e) {
  const t = utc(e.ts), dir = e.kierunek === 'long' || +e.kierunek > 0 ? 'Long' : 'Short', late = `${num(+e.spoznienie_min)} min`;
  switch (e.type) {
    case 'wejście': return { t, kind: 'enter', text: `${dir} po ${px(+e.cena)}, stop ${px(+e.stop)}, cel ${px(+e.tp2)}. Strefa ${String(e.interwal).toUpperCase()}, absorpcja ${num(+e.absorpcja)} BTC${e['odwrócenie'] === true || e['odwrócenie'] === 'True' ? ', odwrócenie pozycji' : ''}.` };
    case 'zamknięta': return { t, kind: +e.wynik_usdt >= 0 ? 'win' : 'loss', text: `${dir} zamknięty: ${why(e.rodzaj).toLowerCase()}, ${usd(+e.wynik_usdt)}.` };
    case 'przegapione': return { t, kind: 'ghost', text: `Dotknięcie strefy zauważone ${late} po czasie, więc bez wejścia.` };
    case 'pominięte_zamknięcie': return { t, kind: 'ghost', text: `Przeciwna strefa zauważona ${late} po czasie, więc pozycja została.` };
    case 'pominięte_miejsce': return { t, kind: 'ghost', text: `${dir} pominięty: brak przeciwnej strefy, która mogłaby być celem.` };
    case 'rozgrzewka': return { t, kind: 'ghost', text: `Liczę absorpcję nowych świec (${e.do_policzenia}). Wejścia wstrzymane.` };
    case 'reset_konta': return { t, kind: 'ghost', text: `Nowe zasady i konto od nowa: ${num(+e.nowe_konto)} USDT.` };
    default: return { t, kind: 'loss', text: `Krok bota się nie udał: ${String(e.info ?? '').slice(0, 120)}` };
  }
}

// Kopia z GitHuba ma ten sam stan w innym układzie. Strona używa jej tylko do czasu, aż touch E ruszy na serwerze.
export function fromCopy(p) {
  const bot = p.bots.find(b => b.name === 'btc_touch_e');
  const events = (bot.events ?? []).filter(e => SHOW.includes(e.type)).reverse().map(e => ({ ts: e.ts, type: e.type, ...Object.fromEntries([...e.info.matchAll(/([^\s=]+)=(.*?)(?=\s[^\s=]+=|$)/g)].map(m => [m[1], m[2]])) }));
  return { v: 1, now: p.generated_at, seen: p.status?.updated ?? p.generated_at, error: null, price: p.price, pending: p.status?.pending ?? 0, fee: 0.0018, zones: p.zones, candles: [], bot, events, copy: true };
}

export class TouchFeed extends EventTarget {
  constructor(url) { super(); Object.assign(this, { url: url.replace(/\/$/, ''), data: null, zones: [], candles: [], price: 0, big: [], bigUsd: 500000, live: 0, got: 0, tries: 0 }); }
  now() { return Date.now(); }
  get current() { return this.candles[this.candles.length - 1]; }
  get liveOk() { return Date.now() - this.live < 30000; }
  get offline() { return !this.data || Date.now() - this.got > 90000; }
  // Ostatni udany krok bota. Kopia z GitHuba odświeża się rzadziej.
  get late() { return !this.data || !!this.data.error || (this.data.seen != null && Date.now() - this.data.seen > (this.data.copy ? 20 : 5) * 60000); }
  async start() { this.connect(); await Promise.allSettled([this.poll(), this.history()]); const loop = async () => { await this.poll().catch(() => {}); setTimeout(loop, document.hidden ? 60000 : 15000); }; setTimeout(loop, 15000); setInterval(() => this.history().catch(() => {}), 600000); }
  async json(url) { const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(10000) }); if (!r.ok) throw Object.assign(new Error(`kod ${r.status}`), { code: r.status }); return r.json(); }
  async poll() {
    let d;
    try { d = await this.json(`${this.url}/touch`); if (d.v !== 1) throw new Error('nieznana wersja'); }
    catch (e) { if (e.code !== 404 || (this.data && !this.data.copy)) throw e; d = fromCopy(await this.json(COPY)); } // 404: serwer jeszcze nie zna touch E
    this.apply(d);
  }
  apply(d) {
    this.data = d; this.zones = d.zones.map(zone); this.got = Date.now();
    if (!this.candles.length && d.candles.length) this.candles = d.candles.map(row);
    if (!this.price) this.price = d.price;
  }
  async history() { const d = await this.json(REST), c = d.data.map(row); if (c.length) { this.candles = c; if (!this.liveOk) this.price = c[c.length - 1].c; } }
  connect() {
    const ws = new WebSocket('wss://ws.bitget.com/v2/ws/public'), arg = channel => ({ instType: 'USDT-FUTURES', channel, instId: 'BTCUSDT' }); let ping, last = Date.now();
    ws.onopen = () => { ws.send(JSON.stringify({ op: 'subscribe', args: [arg('trade'), arg('candle1H')] })); ping = setInterval(() => { if (Date.now() - last > 60000) ws.close(); else if (ws.readyState === 1) ws.send('ping'); }, 25000); };
    ws.onmessage = e => { last = Date.now(); if (e.data === 'pong') return; const m = JSON.parse(e.data); if (!m.data) return; this.tries = 0; m.arg.channel === 'trade' ? this.trades(m.data) : this.bars(m.data.map(row)); };
    ws.onclose = () => { clearInterval(ping); setTimeout(() => this.connect(), Math.min(30000, 1500 * 2 ** this.tries++)); };
  }
  trades(list) {
    const sum = {}; let top = null;
    for (const x of list) {
      const t = +x.ts, price = +x.price, v = price * x.size, buy = x.side === 'buy'; if (!top || t >= top.t) top = { t, price };
      if (Date.now() - t > 10000) continue; const s = sum[x.side] ??= { usd: 0, buy, price }; s.usd += v;
      if (v >= this.bigUsd) { this.big = [...this.big.slice(-20), { t, price, usd: v, buy }]; this.dispatchEvent(new CustomEvent('big', { detail: { t, price, usd: v, buy } })); }
    }
    if (top) { this.price = top.price; this.live = Date.now(); const c = this.current; if (c) { c.c = top.price; c.h = Math.max(c.h, top.price); c.l = Math.min(c.l, top.price); } }
    for (const s of Object.values(sum)) this.dispatchEvent(new CustomEvent('trade', { detail: s }));
  }
  bars(list) {
    for (const b of list) { const c = this.current; if (!c) return; if (b.t === c.t) Object.assign(c, b); else if (b.t > c.t) { this.candles.push(b); if (this.candles.length > 260) this.candles.shift(); this.dispatchEvent(new Event('close')); } }
  }
}
export const age = t => dur(Date.now() - t);
