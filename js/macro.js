// Kalendarz publikacji i nagłówki. Kalendarz przychodzi z data/macro.json (buduje go GitHub Actions),
// nagłówki z RSS, które przeglądarka może czytać bezpośrednio, plus migawka z tego samego pliku.
import { CFG } from './detector.js';

const LIVE = [
  ['MarketWatch', 'https://feeds.content.dowjones.io/public/rss/mw_bulletins'],
  ['WSJ Markets', 'https://feeds.content.dowjones.io/public/rss/RSSMarketsMain'],
];
const TOPICS = [
  ['Fed i stopy', /\b(fed|fomc|powell|federal reserve|rate (cut|hike)s?|interest rates?|central bank)\b/i, 3],
  ['Inflacja', /\b(cpi|pce|ppi|inflation)\b/i, 3],
  ['Rynek pracy', /\b(payrolls?|jobs report|jobless|unemployment)\b/i, 3],
  ['Cła i geopolityka', /\b(tariffs?|sanctions?|war|missiles?|strikes?|iran|ukraine|taiwan|opec)\b/i, 2],
  ['Krypto', /\b(bitcoin|btc|crypto\w*|stablecoins?|ether(eum)?|coinbase|binance|etfs?)\b/i, 2],
  ['Rynki', /\b(stocks?|nasdaq|s&p|dow|treasury|treasuries|yields?|dollar|recession|gdp|oil|gold)\b/i, 1],
];
const NAMES = [
  [/^CPI m\/m/i, 'Inflacja CPI m/m'], [/^CPI y\/y/i, 'Inflacja CPI r/r'], [/^Core CPI/i, 'Inflacja bazowa CPI'], [/Core PCE/i, 'Inflacja bazowa PCE'], [/^Core PPI/i, 'Bazowe ceny producentów PPI'], [/^PPI/i, 'Ceny producentów PPI'],
  [/Non-Farm/i, 'Payrolls (zatrudnienie poza rolnictwem)'], [/Unemployment Rate/i, 'Stopa bezrobocia'], [/Unemployment Claims/i, 'Wnioski o zasiłek'], [/Federal Funds Rate/i, 'Decyzja Fed o stopach'],
  [/FOMC Meeting Minutes/i, 'Protokół z posiedzenia Fed'], [/FOMC Statement/i, 'Komunikat FOMC'], [/FOMC Press/i, 'Konferencja prasowa Fed'], [/GDP/i, 'PKB USA'], [/Retail Sales/i, 'Sprzedaż detaliczna'],
  [/ISM Manufacturing/i, 'ISM dla przemysłu'], [/ISM Services/i, 'ISM dla usług'], [/JOLTS/i, 'Wakaty JOLTS'], [/Bank Holiday/i, 'Święto bankowe'], [/Crude Oil/i, 'Zapasy ropy'],
];
const polish = t => (NAMES.find(([re]) => re.test(t)) || [0, t])[1];

export class Macro {
  constructor() { this.events = []; this.news = []; this.updated = 0; this.newsAt = 0; this.error = null; }
  async source() { const r = await fetch(`data/macro.json?t=${Math.floor(Date.now() / 300000)}`); if (!r.ok) throw 0; return r.json(); }

  async start(onUpdate) {
    this.onUpdate = onUpdate;
    await Promise.allSettled([this.loadFile(), this.loadLive()]);
    onUpdate();
    setInterval(() => this.loadLive().then(onUpdate, () => {}), 90000);
    setInterval(() => this.loadFile().then(onUpdate, () => {}), 600000);
  }
  async loadFile() {
    try {
      const d = await this.source(); this.updated = Date.parse(d.updated);
      this.events = d.events.map(e => ({ title: polish(e.title), raw: e.title, t: Date.parse(e.date), impact: e.impact, forecast: e.forecast, previous: e.previous }))
        .filter(e => e.t).sort((a, b) => a.t - b.t);
      this.merge(d.news || []); this.error = null;
    } catch { this.error = 'Nie udało się wczytać kalendarza makro.'; }
  }
  async loadLive() {
    const res = await Promise.allSettled(LIVE.map(async ([source, url]) => {
      const r = await fetch(url); const x = new DOMParser().parseFromString(await r.text(), 'text/xml');
      return [...x.querySelectorAll('item')].slice(0, 20).map(i => ({ source, title: i.querySelector('title')?.textContent.trim(), link: i.querySelector('link')?.textContent.trim(), date: i.querySelector('pubDate')?.textContent }));
    }));
    const ok = res.filter(r => r.status === 'fulfilled'); if (ok.length) this.newsAt = Date.now();
    this.merge(ok.flatMap(r => r.value));
  }
  merge(items) {
    const seen = new Map(this.news.map(n => [n.title, n]));
    for (const i of items) {
      const t = Date.parse(i.date);
      if (!i.title || !t || t > Date.now() + 600000 || Date.now() - t > 36 * 3600000 || seen.has(i.title)) continue;
      const topic = TOPICS.find(([, re]) => re.test(i.title)); if (!topic) continue;
      seen.set(i.title, { title: i.title, source: i.source, t, topic: topic[0], weight: topic[2], link: /^https?:\/\//.test(i.link) ? i.link : null });
    }
    this.news = [...seen.values()].sort((a, b) => b.t - a.t).slice(0, 40);
  }
  // Publikacja o dużej wadze, która wstrzymuje wejścia.
  blocking(now, before = CFG.macroBefore, after = CFG.macroAfter) { return this.events.find(e => e.impact === 'High' && now >= e.t - before && now <= e.t + after) || null; }
  next(now) { return this.events.find(e => e.t > now && (e.impact === 'High' || e.impact === 'Medium')) || this.events.find(e => e.t > now) || null; }
  // Czy kalendarz sięga chwili obecnej. Plik obejmuje bieżący tydzień.
  stale(now) { return !this.updated || now - this.updated > 26 * 3600000; }
}
