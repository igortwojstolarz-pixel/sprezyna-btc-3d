// Bot pracujący na serwerze: snapshot() pakuje jego stan, RemoteBot odtwarza go w przeglądarce.
// Połączenie jest jednokierunkowe. Strona tylko czyta, więc nikt z linkiem nie może niczego zmienić.
import { Bot } from './bot.js';
import { MIN, tfOf } from './detector.js';

const clean = r => r && JSON.parse(JSON.stringify(r));

export function snapshot(bot, extra = {}) {
  const { state, range, weak, keep, nearest, past, fakes, brk, pos, retest, retests, info, equity, log, cfg, trades } = bot, last = trades[trades.length - 1], sh = bot.shadows ?? [];
  return clean({ v: 1, tf: MIN, now: Date.now(), state, range, weak: weak && { range: weak.range, brk: weak.brk && { dir: weak.brk.dir, t: weak.brk.t } }, keep, nearest, past: past.slice(-9), fakes, brk, pos, retest, retests, info, equity, log: log.slice(0, 60),
    cfg: { passScore: cfg.passScore, riskPct: cfg.riskPct }, bad: bot.ind ? bot.health() : ['start bota'], rev: `${trades.length}-${last?.t1 ?? 0}`, srev: `${sh.length}-${sh.filter(s => s.r != null).length}-${sh.filter(s => s.done).length}-${sh[sh.length - 1]?.t ?? 0}`, ...extra });
}

export class RemoteBot extends EventTarget {
  constructor(market, url, notes) {
    super();
    Object.assign(this, { m: market, url: url.replace(/\/$/, ''), store: notes, notes: notes.load(), remote: true });
    Object.assign(this, { state: 'SCAN', range: null, weak: null, keep: null, nearest: null, past: [], fakes: [], retest: null, retests: [], brk: null, pos: null, info: null, equity: 0, log: [], trades: [], shadows: [], srev: null, old: false, tf: MIN, cfg: { passScore: 62, riskPct: 0.5 }, bad: [], seen: 0, rev: null });
  }
  get offline() { return Date.now() - this.seen > 25000; }
  start() {
    const loop = async () => { await this.poll().catch(() => {}); setTimeout(loop, document.hidden ? 10000 : this.state === 'BREAK' || this.state === 'POS' ? 1000 : 2000); };
    return loop();
  }
  async get(path) {
    const r = await fetch(this.url + path, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`serwer odpowiedział kodem ${r.status}`);
    return r.json();
  }
  async poll() {
    const s = await this.get('/state'); if (s.v !== 1) throw new Error('nieznana wersja');
    // Najpierw transakcje, potem stan, żeby opis nie wskazywał na wpis, którego jeszcze nie ma.
    const trades = s.rev !== this.rev ? await this.get('/trades') : null;
    const shadows = s.srev && s.srev !== this.srev ? await this.get('/shadows') : null;
    this.apply(s, trades, shadows);
  }
  apply(s, trades, shadows) {
    this.tf = tfOf(s); this.old = !s.srev; // serwer sprzed aktualizacji nie zna duchów
    if (shadows) { this.shadows = shadows; this.srev = s.srev; }
    const was = this.state;
    if (trades) { this.trades = trades; this.rev = s.rev; for (const t of trades) if (this.notes[t.t0]) t.note = this.notes[t.t0]; }
    for (const k of ['state', 'range', 'weak', 'keep', 'nearest', 'past', 'fakes', 'brk', 'pos', 'retest', 'retests', 'info', 'equity', 'log', 'cfg', 'bad', 'started', 'sim', 'phone']) this[k] = s[k] ?? null;
    this.seen = Date.now();
    if (was !== this.state) this.dispatchEvent(new CustomEvent('state', { detail: this.state }));
  }
  health() { return this.offline ? ['bot na serwerze'] : [...Bot.prototype.health.call(this), ...this.bad.map(x => `${x} na serwerze`)]; }
  pnl(...a) { return Bot.prototype.pnl.apply(this, a); }
  // Na serwer nic nie wraca. Notatki zostają w tej przeglądarce.
  save() { for (const t of this.trades) if (t.note) this.notes[t.t0] = t.note; else delete this.notes[t.t0]; this.store.save(this.notes); }
}
