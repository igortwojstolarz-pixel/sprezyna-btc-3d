// Automat stanów bota i konto na papierze. Nigdy nie wysyła zleceń na giełdę.
import { BAR, CFG, MIN, H1, tfOf, maxHold, indicators, detectRange, pastRanges, dossier, breakoutTests, retestCheck, tradePlan, delta, mean } from './detector.js';
import { openShadow, stepShadow, barShadow } from './shadow.js';
import { usd, px, pct, num, dur } from './format.js';

export const STATES = { SCAN: 'Szukam konsolidacji', RANGE: 'Konsolidacja', BREAK: 'Sprawdzam wybicie', POS: 'Pozycja', COOL: 'Przerwa po transakcji' };

export class Bot extends EventTarget {
  constructor(market, macro, store) {
    super();
    this.m = market; this.macro = macro; this.store = store;
    this.state = 'SCAN'; this.range = null; this.nearest = null; this.past = []; this.fakes = []; this.brk = null; this.minT = 0; this.coolUntil = 0;
    this.retest = null; this.retests = []; this.log = []; this.cfg = { ...CFG }; this.away = 'karta była zamknięta';
    const s = store.load();
    this.equity = s.equity ?? 10000; this.trades = s.trades ?? []; this.shadows = s.shadows ?? []; this.pos = s.pos ?? null;
    if (s.passScore) this.cfg.passScore = s.passScore;
    if (s.riskPct) this.cfg.riskPct = s.riskPct;
  }
  save() { this.store.save({ equity: this.equity, trades: this.trades.slice(-500), shadows: this.shadows.slice(-400), pos: this.pos, passScore: this.cfg.passScore, riskPct: this.cfg.riskPct }); }
  say(kind, text) {
    this.log.unshift({ t: this.m.now(), kind, text }); if (this.log.length > 120) this.log.pop();
    this.dispatchEvent(new CustomEvent('log', { detail: { kind, text } }));
  }
  set(state) { if (state !== this.state) { this.state = state; this.dispatchEvent(new CustomEvent('state', { detail: state })); } }

  init() {
    const c = this.m.closed; this.ind = indicators(c);
    this.past = pastRanges(c, this.ind).slice(-8);
    this.say('info', `Wczytano ${c.length} świec ${MIN} min. Wcześniejsze konsolidacje w tle: ${this.past.length}.`);
    if (this.pos) { this.range = this.pos.range; this.set('POS'); this.say('info', 'Wznawiam pozycję na papierze zapisaną wcześniej.'); }
    else { const last = this.past[this.past.length - 1]; this.minT = last ? last.t1 + BAR : 0; this.scan(); }
    this.m.addEventListener('close', e => this.onClose(e.detail));
    this.m.addEventListener('tick', () => this.tick());
  }

  // Pozycja z poprzedniej wizyty: przechodzi po świecach 1 min z czasu, gdy karta była zamknięta.
  replayPosition(minutes) {
    for (const k of minutes) {
      const p = this.pos; if (!p || k.t < p.checked) continue;
      const hitSL = p.dir > 0 ? k.l <= p.sl : k.h >= p.sl, hitTP = p.dir > 0 ? k.h >= p.tp : k.l <= p.tp;
      if (hitSL) return this.exit(p.sl, p.be ? `stop na zero (${this.away})` : `stop loss (${this.away})`, k.t);
      if (hitTP) return this.exit(p.tp, `cel (${this.away})`, k.t);
      if (k.t - p.t >= maxHold(p)) return this.exit(k.c, `limit czasu (${this.away})`, k.t);
      this.track(p.dir > 0 ? k.h : k.l); this.track(p.dir > 0 ? k.l : k.h); p.checked = k.t + 60000;
    }
  }

  // Przerwa w pracy: pozycję i duchy rozlicza według świec 1 min z tego czasu.
  async catchUp(fetchMinutes) {
    const open = this.shadows.filter(s => !s.done), since = [...(this.pos ? [this.pos] : []), ...open].map(x => x.checked); if (!since.length) return;
    for (let from = Math.min(...since); from < Date.now();) {
      const k = await fetchMinutes(from).catch(() => []); if (!k.length) break;
      this.replayPosition(k);
      for (const s of open) for (const x of k) if (x.t >= s.checked && stepShadow(s, x)) this.told(s);
      from = k[k.length - 1].t + 60000; if (k.length < 1000) break;
    }
    this.save();
  }
  // Duchy: wybicia, w które bot nie wszedł, śledzone tak długo, jak trwałaby najdłuższa pozycja.
  follow(k) { for (const s of this.shadows) if (stepShadow(s, k)) this.told(s); }
  told(s) {
    const r = `${s.r >= 0 ? '+' : '−'}${num(Math.abs(s.r), 2)} R`, ago = dur(s.t1 - s.t);
    this.say('ghost', s.kind === 'fake' ? `Pułapka ${s.dir > 0 ? 'górą' : 'dołem'}: wejście bez czekania dałoby ${r} po ${ago} (${s.reason}).`
      : `Odrzucony ${s.dir > 0 ? 'long' : 'short'} dałby ${r} po ${ago} (${s.reason}). ${s.r > 0 ? 'Odmowa kosztowała zysk.' : 'Odmowa się opłaciła.'}`);
    this.save();
  }
  haunt(s) { this.shadows.push(s); if (this.shadows.length > 400) this.shadows.shift(); s.r == null ? this.save() : this.told(s); }

  health() {
    const m = this.m, now = m.now(), bad = [];
    if (now - m.lastTradeT > 15000) bad.push('transakcje');
    if (!m.bookReady) bad.push('arkusz zleceń');
    if (!m.oi || now - m.oiT > 60000) bad.push('open interest');
    return bad;
  }

  scan() {
    const c = this.m.closed, r = detectRange(c, this.ind, c.length - 1, this.minT);
    this.nearest = r.nearest;
    if (!r.range) return;
    this.range = r.range; this.fakes = []; this.refresh(); this.set('RANGE');
    this.say('range', `Konsolidacja ${px(r.range.bottom)}–${px(r.range.top)}, trwa ${dur(r.range.n * BAR)}, ocena ${(r.range.score * 100).toFixed(0)}/100.`);
  }
  refresh() { this.info = dossier(this.range, this.m.closed, this.m.minutes, this.m.oiByBar, this.fakes); }

  onClose({ late }) {
    const c = this.m.closed; this.ind = indicators(c);
    const k = c[c.length - 1];
    for (const s of this.shadows) if (k.t + BAR > s.t && barShadow(s, k, s.kind === 'reject' && s.r == null ? this.look(k, { dir: s.dir, edge: s.edge, atr: s.atr ?? s.risk }, s.rt) : null)) this.told(s);
    if (this.state === 'SCAN') this.scan();
    else if (this.state === 'RANGE') this.followRange(c);
    else if (this.state === 'BREAK') this.judge(k, late);
    else if (this.state === 'POS') {
      const p = this.pos; p.bars++;
      const v = this.look(k, this.guard(), p.rt); if (v) this.mark(p, v, k);
      if (v?.verdict === 'back') this.exit(this.m.price, `prawdziwy powrót do zakresu: ${v.because}`);
      else if (this.m.now() - p.t >= maxHold(p)) this.exit(this.m.price, `minęło ${dur(maxHold(p))} bez dojścia do celu`);
      else this.save();
    } else if (this.state === 'COOL' && k.t >= this.coolUntil) { this.set('SCAN'); this.range = null; this.say('info', 'Koniec przerwy, szukam nowej konsolidacji.'); this.scan(); }
  }
  followRange(c) {
    const k = c[c.length - 1], r = this.range, buf = CFG.breakBuffer * this.ind.atr[c.length - 1];
    if (k.c > r.top + buf || k.c < r.bottom - buf) return; // tick zajmie się wybiciem
    const d = detectRange(c, this.ind, c.length - 1, this.minT, CFG.keepScore); this.nearest = d.nearest;
    if (!d.range) {
      this.say('info', 'Zakres przestał spełniać warunki konsolidacji. Szukam dalej.');
      this.past.push({ ...r, exit: 0 }); this.range = null; this.set('SCAN'); return;
    }
    this.range = d.range; this.refresh();
  }

  // Retest czy powrót: pilnuje krawędzi, z której cena wyszła. Przed wejściem i w trakcie pozycji tak samo.
  guard() { const p = this.pos, b = this.brk; return p ? { dir: p.dir, edge: p.dir > 0 ? p.range.top : p.range.bottom, atr: p.atr ?? p.range.atr } : b?.out ? b : null; }
  look(k, g, prev) {
    const m = this.m, c = m.candles, i = c.findLastIndex(x => x.t === k.t), o0 = i > 0 ? m.oiByBar.get(c[i - 1].t) : null, o1 = k.closed ? m.oiByBar.get(k.t) : m.oi;
    return retestCheck({ dir: g.dir, edge: g.edge, atr: g.atr, candle: k, elapsed: k.closed ? 1 : (m.now() - k.t) / BAR, avgVol: mean(c.slice(Math.max(0, i - 20), Math.max(0, i)).map(x => x.v)),
      oiPct: o0 && o1 ? (o1 / o0 - 1) * 100 : null, waited: prev?.verdict === 'wait' && prev.inside });
  }
  // Zapisuje wyrok po zamkniętej świecy, x to wybicie albo pozycja.
  mark(x, v, k) {
    const g = this.guard(), again = x.rt?.verdict === v.verdict && k.t - x.rt.t <= BAR; x.rt = { ...v, t: k.t, edge: g.edge, dir: g.dir }; if (v.verdict === 'held' && !again) x.held = (x.held ?? 0) + 1;
    this.retests.push({ t: k.t, edge: g.edge, dir: g.dir, verdict: v.verdict }); if (this.retests.length > 8) this.retests.shift();
    if (v.verdict === 'held' && !again) this.say('retest', `Retest obroniony: cena wróciła do krawędzi ${px(g.edge)}, a świeca zamknęła się po stronie wybicia. Obrona ${v.hold.toFixed(0)}/100.`);
    if (v.verdict === 'wait') this.say('retest', v.inside ? `Retest trwa: świeca zamknęła się lekko w zakresie, ale bez dużego nacisku (obrona ${v.hold.toFixed(0)}/100). Daję jej jeszcze jedną świecę.` : `Retest trwa: świeca zamknęła się poza zakresem, ale obrona jest słaba (${v.hold.toFixed(0)}/100: ${v.because}).`);
  }
  watch() {
    const g = this.guard(), x = this.pos ?? this.brk, k = this.m.current, live = g && k && !k.closed ? this.look(k, g, x.rt) : null;
    this.retest = live ? { ...live, live: true, t: k.t, edge: g.edge, dir: g.dir } : g && x.rt && k && k.t - x.rt.t <= BAR ? x.rt : null;
    if (this.retest) this.retest.atr = g.atr;
  }

  tick() {
    const m = this.m, p = m.price; if (!p || !this.ind) return;
    const atr = this.ind.atr[this.ind.atr.length - 1], now = { t: m.now(), h: p, l: p, c: p };
    this.follow(now);
    if (this.state === 'RANGE') {
      const buf = CFG.breakBuffer * atr, r = this.range, dir = p > r.top + buf ? 1 : p < r.bottom - buf ? -1 : 0;
      if (dir) {
        const last = m.closed[m.closed.length - 1];
        this.brk = { dir, t: m.now(), bars: 0, atr, edge: dir > 0 ? r.top : r.bottom, oi0: m.oiByBar.get(last.t) ?? null, ext: p, result: null };
        this.set('BREAK'); this.evaluate(m.current); this.brk.early = openShadow('fake', this.brk.plan, m.now(), { why: [], edge: this.brk.edge });
        this.say('break', `Cena wyszła ${dir > 0 ? 'górą' : 'dołem'} z zakresu przy ${px(p)}. Sprawdzam, czy to nie pułapka.`);
      }
    } else if (this.state === 'BREAK') {
      const b = this.brk; b.ext = b.dir > 0 ? Math.max(b.ext, p) : Math.min(b.ext, p); stepShadow(b.early, now);
      this.evaluate(m.current);
    } else if (this.state === 'POS') this.manage(p);
    this.watch();
  }

  evaluate(candle) {
    const m = this.m, b = this.brk, r = this.range, c = m.closed;
    const box = c.filter(x => x.t >= r.t0 && x.t <= r.t1), after = m.candles.filter(x => x.t > r.t1);
    const cvdNow = [...box, ...after].reduce((s, x) => s + delta(x), 0);
    const f = m.flow(60000), im = m.imbalance();
    const vol = after.reduce((s, x) => s + x.v, 0), lq = m.liqs.filter(l => l.t >= b.t - BAR).reduce((s, l) => s + l.qty, 0);
    const elapsed = candle.closed ? 1 : (m.now() - candle.t) / BAR;
    b.result = breakoutTests({ dir: b.dir, edge: b.edge, atr: b.atr, candle, elapsed, avgVol: mean(box.map(x => x.v)), cvdNow, cvdLo: this.info.cvdLo, cvdHi: this.info.cvdHi,
      oiPct: b.oi0 && m.oi ? (m.oi / b.oi0 - 1) * 100 : null, imbalance: im ? im.value : null, ofi: f.ofi, liqShare: vol ? lq / vol : null, spot: m.spotShare(candle.t), price: m.price,
      retest: b.out ? (candle.closed ? null : this.look(candle, b, b.rt)) ?? b.rt : null, volBest: b.volBest });
    const entry = m.best ? (b.dir > 0 ? m.best.a : m.best.b) : m.price;
    b.plan = tradePlan(b.dir, entry, r, b.atr, this.equity, this.cfg);
    b.vetos = []; b.why = []; const no = (id, t) => { b.vetos.push(t); b.why.push(id); };
    const bad = this.health(); if (bad.length) no('data', `brak świeżych danych: ${bad.join(', ')}`);
    if (b.result.coverage < 75) no('data', 'za mało danych, żeby ocenić wybicie');
    const ev = this.macro.blocking(m.now()); if (ev) no('macro', `publikacja makro w pobliżu: ${ev.title}`);
    for (const x of b.result.against) no(x.id, x.text);
    const lq2 = m.liquidity();
    if (lq2?.spread > CFG.maxSpread) no('liq', `spread jest za szeroki: ${num(lq2.spread * m.price, 1)} $`);
    if (lq2?.ratio != null && lq2.ratio < CFG.minDepth) no('liq', `arkusz jest pusty: ${num(lq2.ratio * 100)}% zwykłej głębokości`);
    if (b.plan.netRR < CFG.minNetRR) no('fee', `prowizja zjada zysk: po kosztach ${b.plan.netRR.toFixed(2).replace('.', ',')} zysku na 1 ryzyka`);
    return b;
  }

  // Wyrok zapada tylko na zamknięciu świecy.
  judge(k, late) {
    const b = this.brk, side = b.dir > 0 ? 'górą' : 'dołem'; b.bars++;
    const v = b.out ? this.look(k, b, b.rt) : null; if (v) this.mark(b, v, k);
    this.evaluate(k);
    if (v ? v.verdict === 'back' : b.dir * (k.c - b.edge) <= 0) {
      this.fakes.push({ dir: b.dir, t: k.t, price: b.ext }); this.haunt({ ...b.early, bar: k.t });
      this.say('fake', b.out ? `Prawdziwy powrót do strefy, a nie retest: ${v.because}. Wybicie ${side} było fałszywe, bez transakcji.` : `Fałszywe wybicie ${side}. Świeca zamknęła się z powrotem w zakresie (${px(k.c)}), bez transakcji.`);
      this.dispatchEvent(new CustomEvent('fake', { detail: b }));
      this.brk = this.retest = null; this.range.t1 = k.t; this.refresh(); this.set('RANGE'); return;
    }
    const s = b.result.score, okClose = b.result.over >= CFG.breakBuffer; b.volBest = Math.max(b.volBest ?? 0, b.result.rvol); if (okClose) b.out = true;
    if (late) this.say('info', 'Była przerwa w danych na zamknięciu świecy, więc tej świecy nie oceniam.');
    else if (s >= this.cfg.passScore && okClose && !b.vetos.length) return this.enter();
    if (b.bars >= CFG.maxWaitBars + (b.rt ? CFG.retestBars : 0) || b.why.includes('fee')) {
      const low = s < this.cfg.passScore, why = [...new Set([...b.why, low && 'score', !okClose && 'close', late && 'data'].filter(Boolean))];
      this.say('reject', `Odpuszczam wybicie ${side}: ${b.vetos[0] ?? (low ? `ocena ${s.toFixed(0)} na wymagane ${this.cfg.passScore}` : late ? 'przerwa w danych' : 'świeca zamknęła się za blisko krawędzi')}. Sprawdzę, co by z tego było.`);
      this.haunt(openShadow('reject', b.plan, this.m.now(), { why, edge: b.edge, atr: b.atr, bar: k.t, score: Math.round(s), tests: b.result.tests.map(({ name, s }) => ({ name, s: s == null ? null : Math.round(s * 100) / 100 })) }));
      this.past.push({ ...this.range, exit: b.dir }); this.minT = k.t; this.brk = null; this.range = null; this.set('SCAN');
    } else if (!late && v?.verdict !== 'wait') this.say('wait', `Świeca zamknięta poza zakresem, ocena ${s.toFixed(0)}/${this.cfg.passScore}${b.vetos.length ? `, blokada: ${b.vetos[0]}` : ''}. Czekam na następną.`);
  }

  enter() {
    const b = this.brk, p = b.plan, now = this.m.now();
    this.pos = { ...p, tf: MIN, atr: b.atr, rt: b.rt ?? null, held: b.held ?? 0, t: now, checked: now, bars: 0, score: b.result.score, be: false, sl0: p.sl, range: this.range, tests: b.result.tests.map(({ name, s, value }) => ({ name, s, value })), best: 0, worst: 0, ctx: this.context() };
    this.set('POS'); this.save();
    this.say('enter', `${p.dir > 0 ? 'LONG' : 'SHORT'} na papierze po ${px(p.entry)}. Stop ${px(p.sl)}, cel ${px(p.tp)}, ocena ${b.result.score.toFixed(0)}/100.`);
  }
  track(price) { const p = this.pos, d = p.dir * (price - p.entry); p.best = Math.max(p.best ?? 0, d); p.worst = Math.min(p.worst ?? 0, d); }
  // Stan rynku zapisywany w journalu w chwili wejścia.
  context() {
    const m = this.m, c = m.closed, h = c[c.length - 1 - H1], oi = h && m.oiByBar.get(h.t), f = m.flow(BAR), L = m.liqMap, e = this.macro.next?.(m.now()), out = [];
    if (oi && m.oi) out.push(['Open interest, 1 h', pct((m.oi / oi - 1) * 100, 2)]);
    out.push([`Delta, ${MIN} min`, `${f.delta >= 0 ? '+' : '−'}${num(Math.abs(f.delta))} BTC`]);
    const sp = m.spotShare(m.current.t); if (sp != null) out.push(['Rynek spot, delta świecy', pct(sp * 100)]);
    if (m.funding != null) out.push(['Funding', pct(m.funding * 100, 4)]);
    if (L?.up[0]) out.push(['Likwidacje shortów', `${px(L.up[0].price)} (${pct(L.up[0].dist * 100)})`]);
    if (L?.down[0]) out.push(['Likwidacje longów', `${px(L.down[0].price)} (${pct(L.down[0].dist * 100)})`]);
    if (e) out.push(['Następna publikacja', e.title]);
    return out;
  }
  manage(price) {
    const p = this.pos; p.checked = this.m.now(); this.track(price);
    if (p.dir * (price - p.sl) <= 0) return this.exit(price, p.be ? 'stop na zero' : 'stop loss');
    if (p.dir * (price - p.tp) >= 0) return this.exit(p.tp, 'cel osiągnięty');
    if (!p.be && p.dir * (price - p.entry) >= p.risk) {
      p.be = true; p.sl = p.entry + p.dir * p.cost; this.save();
      this.say('info', `Zysk równy ryzyku. Stop przesunięty na zero (${px(p.sl)}, z prowizją).`);
    }
    const ev = this.macro.blocking(this.m.now(), 2 * 60000, 0);
    if (ev) this.exit(price, `za chwilę publikacja makro: ${ev.title}`);
  }
  pnl(price = this.m.price, p = this.pos) {
    const gross = p.dir * (price - p.entry) * p.qty, fees = (p.entry + price) * p.qty * CFG.fee;
    return { usd: gross - fees, r: (gross - fees) / ((p.risk + p.cost) * p.qty) };
  }
  exit(price, reason, t = this.m.now()) {
    const p = this.pos, r = this.pnl(price, p);
    this.equity += r.usd;
    this.track(price);
    const rg = p.range, from = Math.max(rg.t0 - 4 * BAR, p.t - 50 * BAR), bars = this.m.candles.filter(k => k.t >= from && k.t <= t).slice(-75).map(k => [k.t, k.o, k.h, k.l, k.c].map(v => Math.round(v * 10) / 10));
    this.trades.push({ tf: tfOf(p), dir: p.dir, t0: p.t, t1: t, entry: p.entry, exit: price, usd: r.usd, r: r.r, reason, score: p.score, sl0: p.sl0, tp: p.tp, qty: p.qty, fees: (p.entry + price) * p.qty * CFG.fee,
      held: p.held ?? 0, mfe: p.best / p.risk, mae: p.worst / p.risk, tests: p.tests, ctx: p.ctx, range: { t0: rg.t0, t1: rg.t1, top: rg.top, bottom: rg.bottom }, bars });
    this.say(r.usd >= 0 ? 'win' : 'loss', `Zamknięcie po ${px(price)}: ${reason}. Wynik ${usd(r.usd)} (${pct(r.usd / (this.equity - r.usd) * 100, 2)} konta).`);
    if (this.range) this.past.push({ ...p.range, exit: p.dir });
    const c = this.m.closed, last = c[c.length - 1].t;
    this.pos = null; this.brk = null; this.retest = null; this.range = null; this.minT = last + BAR; this.coolUntil = last + CFG.cooldownBars * BAR;
    this.set('COOL'); this.save();
  }
}
