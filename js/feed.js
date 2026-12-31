// Dane rynkowe: Market trzyma stan, LiveFeed zasila go z Binance Futures, SimFeed z wymyślonego scenariusza.
import { BAR, MIN, TF, clamp } from './detector.js';
import { liquidationMap, bingxMap, usable } from './liq.js';

const REST = 'https://fapi.binance.com';
const WS = 'wss://fstream.binance.com';
// Publiczne dane rynku spot, osobny adres Binance tylko do odczytu.
const SPOT = 'https://data-api.binance.vision', SPOT_WS = 'wss://data-stream.binance.vision';
const SYM = 'BTCUSDT', sym = 'btcusdt';

export class Market extends EventTarget {
  constructor() {
    super();
    this.candles = []; this.minutes = []; this.oiByBar = new Map();
    this.bids = new Map(); this.asks = new Map(); this.bookReady = false; this.best = null;
    this.price = 0; this.oi = null; this.oiT = 0; this.mark = 0; this.index = 0; this.funding = null; this.nextFunding = 0;
    this.secs = []; this.liqs = []; this.big = []; this.lastTradeT = 0; this.clock = 0; this.bigUsd = 500000;
    this.spot = new Map(); this.spotT = 0; this.spotPrice = 0; this.bookS = [];
    this.hourly = []; this.liqData = null; this.liqMap = null;
  }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  now() { return this.clock || Date.now(); }
  get closed() {
    const c = this.candles;
    return c.length && !c[c.length - 1].closed ? c.slice(0, -1) : c.slice();
  }
  get current() { return this.candles[this.candles.length - 1]; }

  sec(t) {
    const s = Math.floor(t / 1000) * 1000; let last = this.secs[this.secs.length - 1];
    if (!last || s > last.t) { last = { t: s, buy: 0, sell: 0, n: 0, ofi: 0, ofiAbs: 0 }; this.secs.push(last); if (this.secs.length > 1800) this.secs.shift(); }
    return last;
  }
  trade(t, price, qty, buy) {
    this.price = price; this.lastTradeT = t; this.clock = Math.max(this.clock, t);
    const s = this.sec(t); s[buy ? 'buy' : 'sell'] += qty; s.n++;
    const usd = price * qty;
    if (usd >= this.bigUsd) { this.big.push({ t, price, usd, buy }); if (this.big.length > 60) this.big.shift(); this.emit('big', { t, price, usd, buy }); }
    this.emit('trade', { t, price, usd, buy });
  }
  candle(k, late = false) {
    const c = this.candles, last = c[c.length - 1];
    if (!last || k.t > last.t) {
      if (last && !last.closed) { last.closed = true; this.finishBar(last, true); }
      c.push(k); if (c.length > 700) c.shift();
      if (k.closed) this.finishBar(k, late);
    } else if (k.t === last.t) {
      const was = last.closed; Object.assign(last, k); last.closed = was || k.closed;
      if (!was && k.closed) this.finishBar(last, late);
    }
  }
  finishBar(k, late) {
    if (this.oi && !late) this.oiByBar.set(k.t, this.oi);
    this.emit('close', { candle: k, late });
  }
  minute(k) {
    const m = this.minutes, last = m[m.length - 1];
    if (!last || k.t > last.t) { m.push(k); if (m.length > 1500) m.shift(); }
    else if (k.t === last.t) m[m.length - 1] = k;
  }
  liq(t, price, qty, longLiquidated) {
    const l = { t, price, usd: price * qty, qty, long: longLiquidated };
    this.liqs.push(l); if (this.liqs.length > 300) this.liqs.shift(); this.emit('liq', l);
  }
  setOI(t, oi) { this.oi = oi; this.oiT = t; }
  setSpot(t, v, tb, price, at) {
    this.spot.set(t, { v, tb }); if (this.spot.size > 700) this.spot.delete(this.spot.keys().next().value);
    if (at >= this.spotT) { this.spotT = at; this.spotPrice = price; }
  }
  // Przewaga agresywnych kupujących na spocie w danej świecy, od -1 do 1. Null, gdy danych nie ma albo stanęły.
  spotShare(t) { const s = this.spot.get(t); return s?.v && this.now() - this.spotT < 20000 ? (2 * s.tb - s.v) / s.v : null; }

  // Co 2 s zapisuje spread i ilość zleceń do 0,1% od ceny. Normą jest mediana z ostatniej godziny.
  sampleBook(t) {
    const last = this.bookS[this.bookS.length - 1]; if (last && t - last.t < 2000) return;
    const b = this.best, d = this.imbalance(0.001); if (!b || !d) return;
    this.bookS.push({ t, spread: Math.max(0, b.a - b.b) / b.a, depth: d.bid + d.ask }); if (this.bookS.length > 1800) this.bookS.shift();
  }
  liquidity() {
    const s = this.bookS; if (!s.length) return null;
    const med = a => a.sort((x, y) => x - y)[Math.floor(a.length / 2)], now = s.slice(-5), depth = med(now.map(x => x.depth));
    return { spread: med(now.map(x => x.spread)), depth, ratio: s.length >= 60 ? depth / med(s.map(x => x.depth)) : null };
  }

  // Najlepsze oferty + OFI według Conta, Kukanova i Stoikova.
  bookTop(t) {
    let b = 0, a = Infinity;
    for (const p of this.bids.keys()) if (p > b) b = p;
    for (const p of this.asks.keys()) if (p < a) a = p;
    if (!b || a === Infinity) return;
    const n = { b, qb: this.bids.get(b), a, qa: this.asks.get(a) }, o = this.best;
    if (o) {
      const e = (n.b >= o.b ? n.qb : 0) - (n.b <= o.b ? o.qb : 0) - (n.a <= o.a ? n.qa : 0) + (n.a >= o.a ? o.qa : 0);
      const s = this.sec(t); s.ofi += e; s.ofiAbs += Math.abs(e);
    }
    this.best = n; this.sampleBook(t);
  }
  flow(ms) {
    const from = this.now() - ms; let buy = 0, sell = 0, n = 0, ofi = 0, abs = 0;
    for (let i = this.secs.length - 1; i >= 0 && this.secs[i].t >= from; i--) {
      const s = this.secs[i]; buy += s.buy; sell += s.sell; n += s.n; ofi += s.ofi; abs += s.ofiAbs;
    }
    return { buy, sell, n, delta: buy - sell, ofi: abs ? ofi / abs : null };
  }
  imbalance(pct = 0.0025) {
    if (!this.bookReady || !this.price) return null;
    const p = this.price; let b = 0, a = 0;
    for (const [k, q] of this.bids) if (k >= p * (1 - pct)) b += q;
    for (const [k, q] of this.asks) if (k <= p * (1 + pct)) a += q;
    return a + b ? { value: (b - a) / (a + b), bid: b, ask: a } : null;
  }
  bookBins(lo, hi, bins) {
    const size = (hi - lo) / bins, bid = new Float32Array(bins), ask = new Float32Array(bins);
    for (const [k, q] of this.bids) { const i = Math.floor((k - lo) / size); if (i >= 0 && i < bins) bid[i] += q; }
    for (const [k, q] of this.asks) { const i = Math.floor((k - lo) / size); if (i >= 0 && i < bins) ask[i] += q; }
    return { bid, ask, lo, size };
  }
  // Ściany: przedziały po $10 wyraźnie większe od typowych po tej samej stronie.
  walls() {
    if (!this.bookReady) return { bid: null, ask: null };
    const find = map => {
      const g = new Map();
      for (const [k, q] of map) { if (Math.abs(k / this.price - 1) > 0.006) continue; const b = Math.floor(k / 10) * 10; g.set(b, (g.get(b) || 0) + q); }
      const v = [...g.values()].sort((x, y) => x - y); if (v.length < 6) return null;
      const med = v[Math.floor(v.length / 2)]; let best = null;
      for (const [k, q] of g) if (!best || q > best.qty) best = { price: k + 5, qty: q, times: q / med };
      return best.times >= 3 ? best : null;
    };
    return { bid: find(this.bids), ask: find(this.asks) };
  }
  // Mapa likwidacji: BingX, gdy dane są świeże, inaczej szacunek z open interest.
  refreshLiq() {
    if (!this.price || !this.candles.length) return;
    if (usable(this.liqData, this.now())) { this.liqMap = bingxMap(this.liqData, this.price); return; }
    const c = this.candles, first = c.find(k => this.oiByBar.has(k.t))?.t ?? Infinity;
    const bars = [...this.hourly.filter(k => k.t + 3600000 <= first), ...c.filter(k => k.t >= first).map(k => ({ h: k.h, l: k.l, c: k.c, oi: k === this.current ? this.oi : this.oiByBar.get(k.t) }))];
    this.liqMap = liquidationMap(bars, this.price);
  }
  prune() {
    for (const m of [this.bids, this.asks]) for (const k of m.keys()) if (Math.abs(k / this.price - 1) > 0.03) m.delete(k);
  }
}

const parseK = (k, now) => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5], tb: +k[9], closed: k[6] < now });
const get = async path => {
  const r = await fetch(REST + path, { cache: 'no-store' });
  if (!r.ok) throw new Error(`Binance odpowiedział kodem ${r.status}`);
  return r.json();
};
export const fetchMinutes = async (from, limit = 1000) => (await get(`/fapi/v1/klines?symbol=${SYM}&interval=1m&startTime=${from}&limit=${limit}`)).map(k => parseK(k, Date.now()));

export class LiveFeed {
  constructor(m) { this.m = m; this.status = { market: 'łączę', book: 'łączę', oi: 'łączę', spot: 'łączę' }; this.lastPoll = 0; this.offset = 0; }

  async start() {
    await this.history();
    this.openMarket(); this.openBook(); this.loadSpot(500); this.openSpot(); this.pollOI(); this.loadLiq(); setInterval(() => this.loadLiq(), 120000); setInterval(() => this.loadHourly(), 6 * 3600000);
    // Zapas na wypadek ciszy w strumieniu. Główny rytm nadają wiadomości WebSocket, bo timery w ukrytej karcie zwalniają.
    this.timer = setInterval(() => { this.backup(); this.heartbeat(); }, 2000);
  }
  async history() {
    const m = this.m;
    const [kb, k1, oh, oi, pi, st] = await Promise.all([
      get(`/fapi/v1/klines?symbol=${SYM}&interval=${TF}&limit=500`), get(`/fapi/v1/klines?symbol=${SYM}&interval=1m&limit=1500`),
      get(`/futures/data/openInterestHist?symbol=${SYM}&period=${TF}&limit=500`).catch(() => []),
      get(`/fapi/v1/openInterest?symbol=${SYM}`).catch(() => null), get(`/fapi/v1/premiumIndex?symbol=${SYM}`), get('/fapi/v1/time')]);
    m.clock = st.serverTime; this.offset = st.serverTime - Date.now();
    // Znacznik OI to moment pomiaru, czyli koniec świecy otwartej jeden interwał wcześniej.
    for (const x of oh) m.oiByBar.set(x.timestamp - BAR, +x.sumOpenInterest);
    if (oi) m.setOI(m.clock, +oi.openInterest);
    this.applyMark(pi.markPrice, pi.indexPrice, pi.lastFundingRate, pi.nextFundingTime);
    const list = kb.map(k => parseK(k, st.serverTime));
    if (!m.candles.length) { m.candles = list; }
    else for (const k of list) if (k.t >= m.current.t) m.candle(k, true); // po przerwie w połączeniu
    m.minutes = k1.map(k => parseK(k, st.serverTime));
    if (!m.hourly.length) this.loadHourly();
    m.price = m.current.c; m.lastTradeT = m.lastTradeT || st.serverTime;
    // Próg „dużej” transakcji zależny od aktualnego obrotu.
    const usdPerMin = m.minutes.slice(-240).reduce((s, k) => s + k.v * k.c, 0) / 240;
    m.bigUsd = clamp(Math.round(usdPerMin * 0.08 / 50000) * 50000, 150000, 2000000);
  }
  // 20 dni świec godzinnych z open interest, tylko do szacunku likwidacji.
  async loadHourly() {
    try {
      const [k, o] = await Promise.all([get(`/fapi/v1/klines?symbol=${SYM}&interval=1h&limit=500`), get(`/futures/data/openInterestHist?symbol=${SYM}&period=1h&limit=500`)]);
      const oi = new Map(o.map(x => [x.timestamp - 3600000, +x.sumOpenInterest]));
      this.m.hourly = k.map(x => ({ t: x[0], h: +x[2], l: +x[3], c: +x[4], oi: oi.get(x[0]) ?? null }));
    } catch { /* szacunek obejdzie się samymi świecami z wykresu */ }
  }
  async loadLiq() {
    try { const r = await fetch(`data/liq.json?t=${Math.floor(Date.now() / 60000)}`); if (r.ok) this.m.liqData = await r.json(); } catch { /* zostaje poprzednia mapa */ }
  }
  applyMark(mark, index, fr, next) { const m = this.m; m.mark = +mark; m.index = +index; m.funding = +fr; m.nextFunding = +next; }

  socket(url, key, onmsg) {
    let retry = 0;
    const open = () => {
      const ws = new WebSocket(url);
      ws.onopen = () => { this.status[key] = 'na żywo'; if (retry) this.onReconnect(key); retry = 0; };
      ws.onmessage = e => { const d = JSON.parse(e.data); onmsg(d.stream, d.data); this.heartbeat(); };
      ws.onclose = () => { this.status[key] = 'łączę ponownie'; if (key === 'book') this.synced = false; setTimeout(open, Math.min(30000, 1000 * 2 ** retry++)); };
      ws.onerror = () => ws.close();
    };
    open();
  }
  onReconnect(key) {
    if (key === 'market') this.history().catch(() => {});
    if (key === 'book') this.syncBook();
    if (key === 'spot') this.loadSpot(500);
  }
  // Spot jest dodatkiem: gdy nie odpowiada, test „Rynek spot" po prostu nie bierze udziału w ocenie.
  async loadSpot(limit) {
    this.spotAt = Date.now();
    try {
      const r = await fetch(`${SPOT}/api/v3/klines?symbol=${SYM}&interval=${TF}&limit=${limit}`, { cache: 'no-store' }); if (!r.ok) return;
      for (const k of await r.json()) this.m.setSpot(k[0], +k[5], +k[9], +k[4], Math.min(k[6], Date.now() + this.offset));
    } catch { /* spróbuje ponownie */ }
  }
  openSpot() {
    this.socket(`${SPOT_WS}/stream?streams=${sym}@kline_${TF}`, 'spot', (_, d) => this.m.setSpot(d.k.t, +d.k.v, +d.k.V, +d.k.c, d.E));
  }
  openMarket() {
    const s = ['aggTrade', `kline_${TF}`, 'kline_1m', 'markPrice@1s', 'forceOrder'].map(x => `${sym}@${x}`).join('/');
    this.socket(`${WS}/market/stream?streams=${s}`, 'market', (stream, d) => {
      const m = this.m;
      if (d.E) m.clock = Math.max(m.clock, d.E);
      if (stream.endsWith('aggTrade')) { if (d.a > (this.lastId || 0)) { this.lastId = d.a; m.trade(d.T, +d.p, +d.q, !d.m); } }
      else if (stream.includes('kline')) {
        const k = d.k, c = { t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v, tb: +k.V, closed: k.x };
        if (k.i === TF) m.candle(c); else m.minute(c);
      } else if (stream.includes('markPrice')) this.applyMark(d.p, d.i, d.r, d.T);
      else if (stream.endsWith('forceOrder')) m.liq(d.o.T, +d.o.ap, +d.o.z || +d.o.q, d.o.S === 'SELL');
    });
  }
  openBook() {
    this.buf = []; this.lastU = 0;
    this.socket(`${WS}/public/stream?streams=${sym}@depth@100ms`, 'book', (_, d) => {
      if (!this.synced) { this.buf.push(d); if (this.buf.length > 600) this.buf.shift(); if (!this.syncing && this.buf.length > 3) this.syncBook(); return; }
      if (d.pu !== this.lastU) { this.synced = false; this.buf = [d]; return; }
      this.applyDepth(d);
    });
  }
  applyDepth(d) {
    const m = this.m;
    for (const [p, q] of d.b) +q ? m.bids.set(+p, +q) : m.bids.delete(+p);
    for (const [p, q] of d.a) +q ? m.asks.set(+p, +q) : m.asks.delete(+p);
    this.lastU = d.u; this.bookAt = Date.now(); m.bookTop(d.T || d.E);
    if ((this.nd = (this.nd || 0) + 1) % 600 === 0) m.prune();
  }
  async syncBook() {
    if (this.syncing) return; this.syncing = true;
    const m = this.m, wait = ms => new Promise(r => setTimeout(r, ms));
    try {
      const s = await get(`/fapi/v1/depth?symbol=${SYM}&limit=1000`);
      m.bids = new Map(s.bids.map(([p, q]) => [+p, +q])); m.asks = new Map(s.asks.map(([p, q]) => [+p, +q])); m.best = null;
      m.bookReady = true; this.bookAt = Date.now(); // migawka jest świeża, więc od razu ją widać
      // Migawka zwykle wyprzedza strumień: czekamy, aż zmiany ją dogonią.
      let q = []; for (let i = 0; i < 50 && !(q = this.buf.filter(d => d.u >= s.lastUpdateId)).length; i++) await wait(100);
      if (!q.length || q[0].U > s.lastUpdateId) throw new Error('brak ciągłości z migawką');
      this.lastU = q[0].pu;
      for (const d of q) { if (d.pu !== this.lastU) throw new Error('luka w strumieniu'); this.applyDepth(d); }
      this.buf = []; this.synced = true;
    } catch { await wait(400); }
    this.syncing = false;
  }
  // Tryb zapasowy: gdy strumień nie działa, te same dane przychodzą zwykłymi zapytaniami.
  async backup() {
    const m = this.m, t = Date.now();
    if (this.synced && t - this.bookAt > 6000) this.synced = false;
    if (this.status.spot !== 'na żywo' && t - this.spotAt > 6000) this.loadSpot(2);
    if (this.status.market !== 'na żywo' && !this.busyM) {
      this.busyM = true;
      try {
        const [tr, kb, k1, pi] = await Promise.all([get(`/fapi/v1/aggTrades?symbol=${SYM}&limit=1000${this.lastId ? `&fromId=${this.lastId + 1}` : ''}`),
          get(`/fapi/v1/klines?symbol=${SYM}&interval=${TF}&limit=3`), get(`/fapi/v1/klines?symbol=${SYM}&interval=1m&limit=3`), get(`/fapi/v1/premiumIndex?symbol=${SYM}`)]);
        for (const d of tr) if (d.a > (this.lastId || 0)) { this.lastId = d.a; m.trade(d.T, +d.p, +d.q, !d.m); }
        const now = Date.now() + this.offset;
        for (const k of kb) if (k[0] >= m.current.t) m.candle(parseK(k, now));
        for (const k of k1) m.minute(parseK(k, now));
        this.applyMark(pi.markPrice, pi.indexPrice, pi.lastFundingRate, pi.nextFundingTime);
        if (this.status.market !== 'na żywo') this.status.market = 'na żywo, co 2 s';
      } catch { if (this.status.market !== 'na żywo') this.status.market = 'łączę ponownie'; }
      this.busyM = false;
    }
    if (!this.synced && !this.syncing && !this.busyB && t - (this.bookAt || 0) > 4000) {
      this.busyB = true;
      try {
        const s = await get(`/fapi/v1/depth?symbol=${SYM}&limit=1000`);
        if (!this.synced && !this.syncing) { m.bids = new Map(s.bids.map(([p, q]) => [+p, +q])); m.asks = new Map(s.asks.map(([p, q]) => [+p, +q])); m.best = null; m.bookTop(m.now()); m.bookReady = true; this.bookAt = Date.now(); }
      } catch { if (Date.now() - (this.bookAt || 0) > 12000) m.bookReady = false; }
      this.busyB = false;
    }
  }
  async pollOI() {
    try { const r = await get(`/fapi/v1/openInterest?symbol=${SYM}`); this.m.setOI(this.m.now(), +r.openInterest); this.status.oi = 'na żywo'; }
    catch { this.status.oi = 'brak odpowiedzi'; }
  }
  heartbeat() {
    const t = Date.now();
    if (t - this.lastPoll > 5000) { this.lastPoll = t; this.pollOI(); }
    if (t - (this.lastTick || 0) > 400) {
      this.lastTick = t;
      this.m.clock = Math.max(this.m.clock, t + this.offset - 1000);
      this.m.emit('tick');
    }
  }
}

/* Symulacja: 1 świeca trwa kilka sekund. Scenariusz: konsolidacja, fałszywe wybicie górą,
   powrót, prawdziwe wybicie, obroniony retest i ruch do celu. Dane są wymyślone i ekran mówi to wprost. */
export class SimFeed {
  constructor(m, { barMs = 7000, seed = 11, dir = 1 } = {}) { this.m = m; this.barMs = barMs; this.dir = dir; this.s = seed; this.status = { market: 'symulacja', book: 'symulacja', oi: 'symulacja', spot: 'symulacja' }; }
  spot(k, at) { const v = k.v * 0.3; this.m.setSpot(k.t, v, v * (0.5 + (k.v ? k.tb / k.v - 0.5 : 0) * 0.8), k.c - 6, at); }
  rnd() { this.s = (this.s * 1664525 + 1013904223) % 4294967296; return this.s / 4294967296; }
  g() { return (this.rnd() + this.rnd() + this.rnd() + this.rnd() - 2) * 1.7; }

  build() {
    const m = this.m, t0 = Math.floor(Date.now() / BAR) * BAR - 300 * BAR;
    let p = 47200, oi = 116000;
    this.mid = 48400; this.half = 130;
    for (let i = 0; i < 300; i++) {
      const o = p, inRange = i >= 262;
      if (!inRange) p += (this.mid - p) / (285 - i) * 1.4 + this.g() * 75;
      else p = this.mid + this.half * 0.72 * Math.sin((i - 262) * 0.62) + this.g() * 18;
      const w = inRange ? 26 : 58, h = Math.max(o, p) + this.rnd() * w, l = Math.min(o, p) - this.rnd() * w;
      const v = (inRange ? 190 : 420) * (0.6 + this.rnd() * 0.8), t = t0 + i * BAR;
      const tb = v * clamp(0.5 + (p - o) / 900 + this.g() * 0.03 - (inRange ? 0.012 * this.dir : 0), 0.2, 0.8);
      const k = { t, o, h, l, c: p, v, tb, closed: true };
      m.candles.push(k); this.spot(k, t + BAR); oi += this.g() * 60 + (inRange ? 22 : 0); m.oiByBar.set(t, oi);
      for (let j = 0; j < MIN; j++) m.minutes.push({ t: t + j * 60000, o, h, l, c: p, v: v / MIN, tb: tb / MIN, closed: true });
    }
    this.p = p; this.oiv = oi; this.t = t0 + 300 * BAR; m.clock = this.t; m.price = p; m.lastTradeT = this.t;
    m.setOI(this.t, oi); m.mark = p; m.index = p + 9; m.funding = 0.00006; m.nextFunding = this.t + 3 * 3600000; m.bookReady = true; m.bigUsd = 450000;
    this.k = 0; this.book();
  }
  // plan na świecę: cel zamknięcia, ekstremum po drodze, mnożnik wolumenu, przewaga kupna, zmiana OI
  plan(i) {
    const { mid: M, half: H, dir: D } = this, r = (a, b) => a + this.rnd() * (b - a);
    if (i === 4) return { to: M + D * H * 0.55, via: M + D * (H + 75), vol: 1.1, buy: 0.5 - D * 0.02, oi: -160 };
    if (i < 8) return { to: M + H * 0.6 * Math.sin(i * 1.3), vol: 0.9, buy: 0.5, oi: 25 };
    if (i === 8) return { to: M + D * H * 0.8, vol: 1, buy: 0.5 + D * 0.04, oi: 60 };
    if (i === 9) return { to: M + D * (H + 95), vol: 3.4, buy: 0.5 + D * 0.17, oi: 620, liq: true };
    if (i === 11) return { to: M + D * (H + 85), via: M + D * (H - 10), vol: 0.8, buy: 0.5 + D * 0.03, oi: 30 }; // retest krawędzi
    if (i < 19) return { to: this.p + D * r(50, 100), vol: 2, buy: 0.5 + D * 0.08, oi: 160 };
    return { to: this.p + this.g() * 40, vol: 1, buy: 0.5, oi: 0 };
  }
  book() {
    const m = this.m, P = Math.round(this.p * 10) / 10; m.bids.clear(); m.asks.clear();
    for (let i = 1; i < 260; i++) {
      const w = (px, s) => (Math.abs(px - (this.mid + s * (this.half + 60))) < 8 ? 5 : 1) * (1 + i / 120) * (0.4 + this.rnd());
      const o = 2; // spread 1 $
      m.bids.set(+(P - i * 2.5 + o).toFixed(1), w(P - i * 2.5, -1) * (1.25 + this.lean * 0.6)); m.asks.set(+(P + i * 2.5 - o).toFixed(1), w(P + i * 2.5, 1) * (1.25 - this.lean * 0.6));
    }
    m.bookTop(this.t);
    const s = m.sec(this.t); s.ofi += this.lean * 6; s.ofiAbs += 14;
  }
  async start() { this.lean = 0; this.build(); this.last = performance.now(); this.timer = setInterval(() => this.step(), 50); }
  step() {
    const now = performance.now(), dt = Math.min(now - this.last, 250) * BAR / this.barMs, m = this.m; this.last = now;
    const barT = Math.floor(this.t / BAR) * BAR, cur = m.current;
    if (cur.t !== barT || cur.closed) { this.pl = this.plan(this.k++); this.from = this.p; m.candle({ t: barT, o: this.p, h: this.p, l: this.p, c: this.p, v: 0, tb: 0, closed: false }); }
    const next = Math.min(this.t + dt, barT + BAR), f = (next - barT) / BAR, pl = this.pl, k = m.current;
    const path = pl.via != null ? (f < 0.45 ? this.from + (pl.via - this.from) * f / 0.45 : pl.via + (pl.to - pl.via) * (f - 0.45) / 0.55) : this.from + (pl.to - this.from) * f;
    this.p = path + this.g() * 7 * (1 - f); this.lean = clamp((pl.buy - 0.5) * 5, -1, 1);
    for (let i = 0; i < 3; i++) {
      const buy = this.rnd() < pl.buy, q = 210 * pl.vol * (next - this.t) / BAR / 3 * (0.4 + this.rnd() * 1.2);
      k.v += q; if (buy) k.tb += q;
      m.trade(this.t + (next - this.t) * (i + 1) / 3, this.p, q * (this.rnd() < 0.05 ? 6 : 1), buy);
    }
    k.c = this.p; k.h = Math.max(k.h, this.p); k.l = Math.min(k.l, this.p);
    this.oiv += pl.oi * (next - this.t) / BAR; m.setOI(next, this.oiv); m.mark = this.p; m.index = this.p + 9;
    if (pl.liq && this.rnd() < 0.05) m.liq(next, this.p, 1 + this.rnd() * 3, this.dir < 0);
    this.t = next; m.clock = next; this.spot(k, next); this.book();
    if (next >= barT + BAR) m.candle({ ...k, closed: true });
    if (now - (this.lt || 0) > 200) { this.lt = now; m.emit('tick'); }
  }
}
