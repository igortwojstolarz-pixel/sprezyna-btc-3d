// Opisy i panele. Wszystko, co widać w 3D, ma tu swoje zdanie po polsku.
import { BAR, CFG, MIN, RETEST, H1, maxHold, delta } from './detector.js';
import { STATES } from './bot.js';
import { netR } from './shadow.js';
import { num, px, usd, pct, btc, big, hm, hms, dur, plural, esc } from './format.js';

const $ = id => document.getElementById(id);
const text = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };
const html = (id, h) => { const e = $(id); if (e._h !== h) { e._h = h; e.innerHTML = h; } };

// Aktualizacja w miejscu, żeby rozwinięte wyjaśnienia nie zamykały się przy odświeżaniu.
function rows(id, items) {
  const host = $(id), key = items.map(i => i.id).join();
  if (host._k !== key) {
    host._k = key; host.replaceChildren(...items.map(i => {
      const d = document.createElement('details'); d.innerHTML = '<summary><b></b><span></span><meter min="0" max="1"></meter></summary><p></p>';
      d.querySelector('b').textContent = i.name; d.querySelector('p').textContent = i.why; d.querySelector('meter').setAttribute('aria-label', i.name); return d;
    }));
  }
  items.forEach((i, n) => { const d = host.children[n]; d.className = i.s == null ? 'none' : ''; d.querySelector('span').textContent = i.value; d.querySelector('meter').value = i.s ?? 0; d.querySelector('p').textContent = i.why; });
}
const facts = (id, list) => html(id, list.filter(Boolean).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join(''));

// Cztery klasyczne kombinacje ceny i open interest.
export function oiReading(dp, doi) {
  if (Math.abs(doi) < 0.05) return 'Open interest stoi w miejscu. Nikt duży nie otwiera ani nie zamyka pozycji.';
  if (dp >= 0) return doi > 0 ? 'Cena i open interest rosną razem: wchodzą nowe longi, w ruchu jest świeży kapitał.' : 'Cena rośnie, a open interest spada: to głównie zamykanie shortów, ruch bez nowego paliwa.';
  return doi > 0 ? 'Cena spada, a open interest rośnie: wchodzą nowe shorty.' : 'Cena i open interest spadają razem: longi wychodzą z rynku.';
}

export class UI {
  constructor(m, bot, macro, feed) { Object.assign(this, { m, bot, macro, feed }); }

  // Zdanie o wybiciu, które bot odrzucił i jeszcze śledzi.
  shadow() {
    const s = (this.bot.shadows ?? []).filter(x => x.r == null).pop(); if (!s) return '';
    const r = netR(s, this.m.price), v = `${r >= 0 ? '+' : '−'}${num(Math.abs(r), 2)} R`;
    if (s.kind === 'weak') return ` Na próbę: ${s.dir > 0 ? 'long' : 'short'} ze słabszego zakresu miałby na razie ${v}.`;
    return s.kind === 'fake' ? ` Dla porównania: wejście w ostatnią pułapkę ${s.dir > 0 ? 'górą' : 'dołem'} dałoby na razie ${v}.` : ` Dla porównania: odrzucony ${s.dir > 0 ? 'long' : 'short'} miałby na razie ${v}.`;
  }
  // Czy ruch z ostatniej godziny ma poparcie na spocie, czy tylko na dźwigni.
  spotNote() {
    const { m } = this, c = m.candles.slice(-H1); if (c.length < H1 || !c.every(k => m.spot.has(k.t))) return '';
    const f = c.reduce((s, k) => s + delta(k), 0) / c.reduce((s, k) => s + k.v, 0), q = c.map(k => m.spot.get(k.t)), v = q.reduce((s, k) => s + k.v, 0), p = v ? q.reduce((s, k) => s + 2 * k.tb - k.v, 0) / v : 0;
    if (Math.abs(f) < 0.03 && Math.abs(p) < 0.03) return ' Od godziny ani kontrakty, ani spot nie mają wyraźnej przewagi.';
    if (f * p < 0 && Math.min(Math.abs(f), Math.abs(p)) >= 0.02) return f > 0 ? ' Od godziny kontrakty kupują, a spot sprzedaje, więc wzrosty opierają się na dźwigni.' : ' Od godziny kontrakty sprzedają, a spot kupuje, więc spadki opierają się na dźwigni.';
    return p >= 0.03 ? ' Od godziny na spocie przeważa kupno.' : p <= -0.03 ? ' Od godziny na spocie przeważa sprzedaż.' : ' Od godziny spot jest neutralny.';
  }

  // Zdanie o retescie, gdy cena jest znowu przy krawędzi, z której wyszła.
  retestNote() {
    const v = this.bot.retest; if (!v) return ''; const n = `${num(v.hold)}/100`;
    if (v.verdict === 'deep') return ` Cena jest w strefie, na ${num(v.pct)}% jej głębokości. To retest całej strefy, więc trzymam pozycję.`;
    return v.live ? { held: ` Cena testuje krawędź ${px(v.edge)} i na razie wygląda to na zwykły retest (obrona ${n}).`, wait: ` Cena testuje krawędź ${px(v.edge)}, jeszcze nie wiadomo, czy ją obroni (${n}).`, back: ` Uwaga: to wygląda na prawdziwy powrót do strefy, a nie retest (obrona ${n}). Decyzja na zamknięciu świecy.` }[v.verdict]
      : { held: ` Ostatnia świeca obroniła krawędź ${px(v.edge)} (${n}).`, wait: ` Retest krawędzi ${px(v.edge)} jest nierozstrzygnięty (${n}).`, back: '' }[v.verdict];
  }

  story() {
    const { m, bot } = this, b = bot, p = m.price, r = b.range, now = m.now();
    if (b.offline) return b.seen ? ['Bot na serwerze nie odpowiada', `Ostatni kontakt ${dur(Date.now() - b.seen)} temu. Rynek poniżej jest na żywo, ale stan bota pochodzi sprzed przerwy. Próbuję ponownie.`] : ['Łączę się z botem na serwerze', 'Rynek poniżej jest już na żywo.'];
    if (b.remote && b.tf !== MIN && b.state !== 'POS') return ['Bot na serwerze czeka na aktualizację', `Wykres pokazuje już świece ${MIN} min, ale bot na serwerze pracuje jeszcze na ${b.tf} min. Przejdzie na ${MIN} min po uruchomieniu na nim polecenia aktualizacji.`];
    if (b.state === 'RANGE') {
      const pos = (p - r.bottom) / r.width, i = b.info, where = pos > 0.75 ? 'przy górnej krawędzi' : pos < 0.25 ? 'przy dolnej krawędzi' : 'w środku zakresu';
      const parts = [`Cena jest ${where}. Zakres ma ${num(r.width)} $ (${num(r.width / r.atr, 1)} ATR), ${plural(r.touchTop.length, 'dotknięcie', 'dotknięcia', 'dotknięć')} góry i ${plural(r.touchBottom.length, 'dotknięcie', 'dotknięcia', 'dotknięć')} dołu.`];
      if (i.signs[0]) parts.push(`${i.signs[0].text[0].toUpperCase()}${i.signs[0].text.slice(1)}.`);
      if (i.fakesUp + i.fakesDown) parts.push(`Fałszywe wybicia do tej pory: ${i.fakesUp} górą, ${i.fakesDown} dołem.`);
      parts.push(`Czekam na wyjście powyżej ${px(r.top)} albo poniżej ${px(r.bottom)}.`);
      return [`Konsolidacja od ${dur(now - r.t0)}: ${px(r.bottom)}–${px(r.top)}`, parts.join(' ')];
    }
    if (b.state === 'BREAK') {
      const k = b.brk, t = [...k.result.tests].filter(x => x.s != null).sort((x, y) => y.w * (1 - y.s) - x.w * (1 - x.s)), good = t.filter(x => x.s >= 0.6).length, left = m.current.t + BAR - now;
      const back = k.dir * (p - k.edge) <= 0;
      return [`Wybicie ${k.dir > 0 ? 'górą' : 'dołem'}. Prawdziwe czy pułapka?`,
        `${back && !b.retest ? 'Cena wróciła do zakresu, to wygląda na pułapkę. ' : ''}Zalicza ${good} z ${t.length} testów, ocena ${k.result.score.toFixed(0)} na wymagane ${b.cfg.passScore}. Najsłabszy punkt: „${t[0].name}” (${t[0].value}). ${k.vetos.length ? `Blokada: ${k.vetos[0]}. ` : ''}Decyzja na zamknięciu świecy za ${left > 90000 ? dur(left) : `${num(Math.max(0, left / 1000))} s`}.${this.retestNote()}`];
    }
    if (b.state === 'POS') {
      const q = b.pos, r2 = b.pnl(), prog = q.dir * (p - q.entry) / q.target;
      return [`${q.dir > 0 ? 'Long' : 'Short'} na papierze: ${usd(r2.usd)}`,
        `Wejście ${px(q.entry)}, teraz ${px(p)}, ${prog >= 0 ? `${num(prog * 100)}% drogi do celu` : 'cena idzie przeciwko pozycji'}. ${q.be ? 'Stop jest już na zero, więc ta pozycja nie powinna stracić.' : `Stop ${px(q.sl)}.`} ${q.wide ? 'Wyjdę też, gdy minie' : 'Wyjdę też, gdy powrót do zakresu okaże się prawdziwy albo minie'} ${dur(q.t + maxHold(q) - now)}.${this.retestNote()}`];
    }
    if (b.state === 'COOL') { const t = b.trades[b.trades.length - 1]; return ['Przerwa po transakcji', `Ostatnia zakończyła się wynikiem ${usd(t.usd)} (${t.reason}). Odczekuję ${dur(CFG.cooldownBars * BAR)}, żeby nie wchodzić od razu w ten sam ruch.${b.keep ? ` Cena wróciła do zakresu ${px(b.keep.range.bottom)}–${px(b.keep.range.top)}, więc potem sprawdzę, czy nadal trwa.` : ''}`]; }
    const w = b.weak, n = w?.range ?? b.nearest;
    if (w?.brk) return ['Szukam konsolidacji', `Cena wyszła ${w.brk.dir > 0 ? 'górą' : 'dołem'} z zakresu ${px(n.bottom)}–${px(n.top)}, który ma tylko ${num(n.score * 100)}/100 i ${plural(Math.min(n.touchTop.length, n.touchBottom.length), 'dotknięcie', 'dotknięcia', 'dotknięć')} słabszej krawędzi. Nie wchodzę, sprawdzam to wybicie na próbę.`];
    if (!n) return ['Szukam konsolidacji', `Od ostatniego wybicia minęło za mało świec. Potrzebuję co najmniej ${dur(CFG.minBars * BAR)} ruchu w jednym zakresie.`];
    const weak = [...n.criteria].sort((x, y) => y.w * (1 - y.s) - x.w * (1 - x.s))[0];
    const why = n.score >= CFG.rangeScore ? (Math.min(n.touchTop.length, n.touchBottom.length) < 2 ? 'krawędzie nie zostały jeszcze dotknięte po dwa razy' : 'cena jest już poza zakresem') : `ocena to ${num(n.score * 100)} na wymagane ${CFG.rangeScore * 100}, najsłabsze kryterium: „${weak.name}” (${weak.value})`;
    return ['Szukam konsolidacji', `Najbliższy kandydat to ostatnie ${dur(n.n * BAR)} między ${px(n.bottom)} a ${px(n.top)}, ale ${why}.${w ? ' Śledzę go na próbę, bez wchodzenia.' : ''}`];
  }

  render() {
    const { m, bot, macro } = this, c = m.closed, now = m.now(), st = bot.state; if (!m.price || !c.length) return;
    const day = c[Math.max(0, c.length - 24 * H1)], dayPct = (m.price / day.c - 1) * 100;
    text('price', px(m.price)); text('chg', `${pct(dayPct, 2)} w 24 h`);
    text('equity', bot.remote && !bot.seen ? '' : `${num(bot.equity, 2)} USDT`); text('equityNote', bot.remote ? 'wirtualne konto, bot na serwerze' : 'wirtualne konto');
    const bad = bot.health(); $('conn').className = `conn ${bad.length ? 'bad' : 'ok'}`; text('conn', bad.length ? `brak: ${bad.join(', ')}` : this.feed.status.market);

    const step = { SCAN: 0, RANGE: 1, BREAK: 2, POS: 3, COOL: 3 }[st];
    html('steps', ['Szukam', 'Konsolidacja', 'Test wybicia', 'Long lub short'].map((s, i) => `<li${i === step ? ' aria-current="step"' : ''}><span>${s}</span></li>`).join(''));
    const [h, s] = this.story(); text('headline', h); text('story', s + (bot.offline || st === 'BREAK' || st === 'POS' ? '' : this.shadow())); document.title = `${px(m.price)} · ${STATES[st]}`;

    this.breakout(); this.retest(); this.position(); this.range(); this.flow(); this.oi(c); this.liq(now); this.macroPanel(now); this.dock();
  }

  breakout() {
    const b = this.bot.brk, on = this.bot.state === 'BREAK' && b?.result; $('secBreak').hidden = !on; if (!on) return;
    text('brkScore', `${b.result.score.toFixed(0)} / ${this.bot.cfg.passScore}`); rows('tests', b.result.tests);
    const pl = b.plan; text('brkNote', b.vetos.length ? `Blokada wejścia: ${b.vetos.join('; ')}.` : `Jeśli przejdzie: ${pl.dir > 0 ? 'long' : 'short'} ze stopem ${px(pl.sl)} i celem ${px(pl.tp)}, po prowizji ${num(pl.netRR, 2)} zysku na 1 ryzyka.`);
  }
  retest() {
    const v = this.bot.retest; $('secRetest').hidden = !v; if (!v) return;
    text('rtScore', `${num(v.hold)} / 100`); rows('rtSigns', v.signs);
    text('rtNote', `${v.live && v.verdict !== 'wait' ? 'Na razie: ' : ''}${v.live && v.verdict !== 'wait' ? RETEST[v.verdict].toLowerCase() : RETEST[v.verdict]}. ${v.verdict === 'deep' ? `Cena jest na ${num(v.pct)}% głębokości strefy. Pozycję zamknie dopiero stop za drugą krawędzią.` : v.verdict === 'back' ? `Główny powód: ${v.because}.` : `Krawędź to ${px(v.edge)}. Im więcej punktów, tym mocniej rynek jej broni.`}`);
  }
  position() {
    const p = this.bot.pos; $('secPos').hidden = !p; if (!p) return;
    const r = this.bot.pnl(); text('posPnl', usd(r.usd));
    facts('posFacts', [['Kierunek', p.dir > 0 ? 'Long' : 'Short'], p.wide && ['Możliwa strata do zysku', `${num((p.risk + p.cost) * p.qty)} do ${num((p.target - p.cost) * p.qty)} USDT`], ['Wejście', `${px(p.entry)} o ${hm(p.t)}`], ['Wielkość', `${num(p.qty, 3)} BTC (${num(p.qty * p.entry)} USDT)`], ['Stop', px(p.sl) + (p.be ? ' (na zero)' : '')], ['Cel', px(p.tp)], ['Wynik w jednostkach ryzyka', `${r.r >= 0 ? '+' : '−'}${num(Math.abs(r.r), 2)} R`], ['Ocena wybicia', `${p.score.toFixed(0)}/100`]]);
  }
  range() {
    const { bot } = this, r = bot.pos?.range || bot.range, n = r || bot.weak?.range || bot.nearest, i = bot.info; if (!n) { text('rngNote', 'Jeszcze za mało świec od ostatniego wybicia.'); facts('rngFacts', []); rows('criteria', []); text('rngScore', ''); text('rngTitle', 'Konsolidacja'); return; }
    text('rngTitle', r ? 'Konsolidacja' : 'Najbliższy kandydat'); text('rngScore', `${num(n.score * 100)} / ${CFG.rangeScore * 100}`); rows('criteria', n.criteria);
    if (!r || !i) { text('rngNote', 'To jeszcze nie jest konsolidacja. Poniżej widać, czego brakuje.'); facts('rngFacts', [['Zakres', `${px(n.bottom)}–${px(n.top)}`], ['Długość', dur(n.n * BAR)]]); return; }
    text('rngNote', i.signs.length ? `${i.lean > 0 ? 'Lekka przewaga w górę' : i.lean < 0 ? 'Lekka przewaga w dół' : 'Sygnały się znoszą'}: ${i.signs.map(s => s.text).join('; ')}.` : 'Kupujący i sprzedający są w równowadze, bez wyraźnej przewagi.');
    facts('rngFacts', [['Zakres', `${px(r.bottom)}–${px(r.top)}`], ['Szerokość', `${num(r.width)} $ (${num(r.width / r.bottom * 100, 2)}%)`], ['Czas trwania', dur(r.t1 + BAR - r.t0)], ['Najwięcej obrotu przy', px(i.poc)], ['70% obrotu między', `${px(i.val)}–${px(i.vah)}`],
      ['Delta w zakresie', `${btc(i.delta)} (${pct(i.deltaPct * 100)})`], ['Open interest w zakresie', i.oiChange == null ? 'brak danych' : pct(i.oiChange, 2)], ['Wolumen: druga połowa do pierwszej', `${num(i.volTrend * 100)}%`],
      i.volVsPrior && ['Wolumen do okresu przed', `${num(i.volVsPrior * 100)}%`], ['Fałszywe wybicia', `${i.fakesUp} górą, ${i.fakesDown} dołem`]]);
  }
  flow() {
    const { m } = this, a = m.flow(60000), f = m.flow(300000), im = m.imbalance(), w = m.walls(), cur = m.current, lq0 = m.liquidity(), sp = m.spotShare(cur.t), sb = m.spot.get(cur.t), share = a.buy + a.sell ? a.buy / (a.buy + a.sell) : 0.5;
    $('splitBuy').style.width = `${share * 100}%`;
    const strong = share > 0.6 ? 'Przez ostatnią minutę wyraźnie dominują kupujący po cenie rynkowej.' : share < 0.4 ? 'Przez ostatnią minutę wyraźnie dominują sprzedający po cenie rynkowej.' : 'Agresywne kupno i sprzedaż są teraz zbliżone.';
    text('flowNote', strong + this.spotNote());
    const lq = m.liqs.filter(l => m.now() - l.t < 3600000), sum = k => lq.filter(l => l.long === k).reduce((s, l) => s + l.usd, 0), last = m.big[m.big.length - 1];
    facts('flowFacts', [['Kupno w ostatniej minucie', `${num(a.buy, 1)} BTC (${num(share * 100)}%)`], ['Sprzedaż w ostatniej minucie', `${num(a.sell, 1)} BTC`], ['Delta bieżącej świecy', btc(delta(cur))], f.n > 0 && ['Delta z 5 minut', btc(f.delta)],
      ['Spot, delta bieżącej świecy', sp == null ? 'brak danych' : `${btc(2 * sb.tb - sb.v)} (${pct(sp * 100)})`],
      ['Napływ zleceń (OFI, 1 min)', a.ofi == null ? 'zbieram' : pct(a.ofi * 100)], ['Arkusz do 0,25% od ceny', im ? `${num(im.bid)} kupno, ${num(im.ask)} sprzedaż` : 'synchronizuję'],
      lq0 && ['Spread', `${num(lq0.spread * m.price, 1)} $`], lq0 && ['Zlecenia do 0,1% od ceny', `${num(lq0.depth)} BTC${lq0.ratio == null ? '' : ` (${num(lq0.ratio * 100)}% zwykłej ilości)`}`],
      w.bid && ['Ściana kupna', `${px(w.bid.price)} (${num(w.bid.qty)} BTC)`], w.ask && ['Ściana sprzedaży', `${px(w.ask.price)} (${num(w.ask.qty)} BTC)`],
      ['Ostatnia duża transakcja', last ? `${last.buy ? 'kupno' : 'sprzedaż'} ${big(last.usd)}, ${hm(last.t)}` : `czekam na ponad ${big(m.bigUsd)}`],
      ['Likwidacje odkąd patrzę (maks. 1 h)', lq.length ? `longi ${big(sum(true))}, shorty ${big(sum(false))}` : 'brak']]);
  }
  oi(c) {
    const { m } = this; if (!m.oi) { text('oiNote', 'Czekam na dane.'); return; }
    const at = n => { const k = c[c.length - n]; return k ? { oi: m.oiByBar.get(k.t), p: k.c } : {}; }, ch = n => { const x = at(n); return x.oi ? { oi: (m.oi / x.oi - 1) * 100, p: (m.price / x.p - 1) * 100 } : null; };
    const h = ch(H1), q = ch(1), d = ch(24 * H1); text('oiNote', h ? `Ostatnia godzina: ${oiReading(h.p, h.oi)[0].toLowerCase()}${oiReading(h.p, h.oi).slice(1)}` : 'Brak historii open interest, zbieram od teraz.');
    const f = m.funding * 100;
    facts('oiFacts', [['Otwarte pozycje', `${num(m.oi)} BTC (${big(m.oi * m.price)})`], ['Zmiana w tej świecy', q ? pct(q.oi, 2) : 'brak'], ['Zmiana 1 h', h ? pct(h.oi, 2) : 'brak'], d && ['Zmiana 24 h', pct(d.oi, 2)],
      ['Funding', `${pct(f, 4)} (${f >= 0 ? 'longi płacą shortom' : 'shorty płacą longom'})`], ['Rozliczenie fundingu za', dur(m.nextFunding - m.now())], m.index && ['Kontrakt względem indeksu', pct((m.mark / m.index - 1) * 100, 3)]]);
  }
  liq(now) {
    const { m } = this; if (performance.now() - (this.liqAt || -9e9) > 3000) { this.liqAt = performance.now(); m.refreshLiq(); }
    const L = m.liqMap; if (!L || !(L.up.length || L.down.length)) { text('liqNote', 'Zbieram dane do mapy.'); html('liqList', ''); text('liqSrc', ''); return; }
    const bx = L.source === 'bingx', u = L.up[0], d = L.down[0], amount = x => bx ? `siła ${num(x.size / L.top * 100)}` : `ok. ${big(x.size)}`;
    const far = x => pct((x.price / m.price - 1) * 100, 1), pull = u && d ? (u.rank > d.rank * 1.3 ? ' Większe i bliższe skupisko jest na górze.' : d.rank > u.rank * 1.3 ? ' Większe i bliższe skupisko jest na dole.' : ' Obie strony są podobnie mocne.') : '';
    text('liqNote', `${u ? `Nad ceną najważniejsze są likwidacje shortów przy ${px(u.price)} (${far(u)}). ` : ''}${d ? `Pod ceną likwidacje longów przy ${px(d.price)} (${far(d)}).` : ''}${pull}`);
    const row = (x, n) => `<li><b>${px(x.price)}</b><span>${far(x)}, ${n}</span><em>${amount(x)}</em><i style="width:${(x.size / L.top * 100).toFixed(0)}%"></i></li>`, by = (a, b) => b.price - a.price;
    html('liqList', [...L.up].sort(by).map(x => row(x, 'shorty')).join('') + `<li class="here">Cena ${px(m.price)}</li>` + [...L.down].sort(by).map(x => row(x, 'longi')).join(''));
    text('liqSrc', bx ? `Źródło: model BingX, sprzed ${dur(now - L.updated)}. Siła 100 to najmocniejsze skupisko na liście, a nie kwota.`
      : `Własny szacunek z open interest Binance przy założonej dźwigni od 10× do 100×. ${m.liqData?.status === 'error' ? 'BingX chwilowo nie odpowiada.' : m.liqData?.status === 'ok' ? 'Dane BingX są zbyt stare.' : ''}`.trim());
  }
  macroPanel(now) {
    const { macro } = this, b = macro.blocking(now), n = macro.next(now);
    text('macroNote', macro.error ?? (b ? `Wstrzymuję wejścia: ${b.title} (${hm(b.t)}).` : macro.stale(now) ? 'Kalendarz jest nieaktualny, więc bot może nie wiedzieć o najbliższej publikacji.' : n ? `Najbliżej: ${n.title} za ${dur(n.t - now)}. Wejścia wstrzymuję 15 minut przed ważną publikacją i 15 minut po niej.` : 'Do końca tygodnia nie ma już zaplanowanych publikacji z USA.'));
    const imp = { High: 'duży wpływ', Medium: 'średni wpływ', Low: 'mały wpływ', Holiday: 'święto' }, day = t => new Date(t).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' });
    html('events', macro.events.filter(e => e.t > now - 3 * 3600000).slice(0, 5).map(e => `<li>${esc(e.title)}<small>${day(e.t)}, ${hm(e.t)}, ${imp[e.impact] ?? ''}${e.forecast ? `, prognoza ${esc(e.forecast)}` : ''}${e.previous ? `, poprzednio ${esc(e.previous)}` : ''}</small></li>`).join(''));
    html('news', macro.news.slice(0, 9).map(x => `<li>${x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a>` : esc(x.title)}<small>${esc(x.topic)}, ${esc(x.source)}, ${dur(Math.max(0, Date.now() - x.t))} temu</small></li>`).join('') || '<li>Brak nagłówków z ostatnich 36 godzin.</li>');
  }
  dock() {
    const { bot } = this, t = bot.trades;
    html('log', bot.log.slice(0, 60).map(l => `<li class="${l.kind}"><time>${hms(l.t).slice(0, 5)}</time><span>${esc(l.text)}</span></li>`).join(''));
    const w = t.filter(x => x.usd > 0).length; text('stats', t.length ? `${w} z ${t.length} na plus` : '');
    html('trades', t.length ? `<tr><th>Godzina</th><th>Kierunek</th><th>Powód wyjścia</th><th class="r">Wynik</th></tr>${t.slice(-30).reverse().map(x => `<tr><td>${hm(x.t0)}</td><td>${x.dir > 0 ? 'Long' : 'Short'}</td><td>${esc(x.reason)}</td><td class="r ${x.usd >= 0 ? 'pos' : 'neg'}">${usd(x.usd)}</td></tr>`).join('')}` : '<tr><td>Jeszcze żadnej. Bot wchodzi dopiero po potwierdzonym wybiciu z konsolidacji.</td></tr>');
  }
}

export const INFO = remote => `
<h2>Jak działa bot</h2>
<p>Działa ${remote ? 'na serwerze przez całą dobę' : 'w tej karcie przeglądarki'}, na danych na żywo z Binance Futures (kontrakt BTCUSDT). Handluje tylko wirtualnymi pieniędzmi i nie ma połączenia z żadnym kontem.</p>
<h3>1. Wykrywa konsolidację</h3>
<p>Po każdej zamkniętej świecy sprawdza okna od ${CFG.minBars * MIN / 60} do ${CFG.maxBars * MIN / 60} godzin i ocenia je siedmioma kryteriami: Choppiness Index, dotknięcia krawędzi, efektywność ruchu, nachylenie, ADX, kurczenie się zmienności i ścisk Bollingera. Potrzebuje 75 punktów na 100 i co najmniej dwóch dotknięć z każdej strony. Kliknij kryterium w panelu, żeby zobaczyć, co mierzy.</p>
<p>W trakcie konsolidacji zbiera też to, czego nie widać na świecach: przy jakiej cenie przeszło najwięcej obrotu, kto agresywnie kupuje lub sprzedaje bez efektu (absorpcja), czy przybywa otwartych pozycji i ile było fałszywych wybić.</p>
<h3>2. Sprawdza wybicie</h3>
<p>Gdy cena wyjdzie poza krawędź o 0,15 ATR, rusza jedenaście testów. Najwięcej ważą open interest, zamknięcie świecy, wolumen i delta. Jeden z testów sprawdza, czy ruch potwierdza rynek spot, czyli kupno prawdziwego BTC, a nie samych kontraktów. Wyrok zapada dopiero na zamknięciu świecy ${MIN} min. Jeśli pierwsza świeca wróci do zakresu, wybicie było fałszywe. Na potwierdzenie bot czeka najwyżej trzy świece, a gdy trwa retest, pięć.</p>
<h3>Retest czy prawdziwy powrót do strefy</h3>
<p>Po wybiciu cena często wraca do krawędzi, a czasem testuje całą strefę. Bot ocenia wtedy obronę krawędzi od 0 do 100: gdzie zamyka się świeca (40 punktów), kto naciska w delcie (20), czy open interest ucieka (15), czy cofnięcie jest ciche (15) i czy krawędź odrzuciła cenę (10).</p>
<ul><li><b>Retest obroniony:</b> cena dotknęła krawędzi, a świeca zamknęła się po stronie wybicia z co najmniej 50 punktami. Przed wejściem to dodatkowy argument za.</li><li><b>Retest trwa:</b> świeca zamknęła się lekko w zakresie, ale bez nacisku. Przed wejściem dostaje jeszcze jedną świecę.</li><li><b>Prawdziwy powrót:</b> zamknięcie głębiej niż 0,35 ATR, zamknięcie w zakresie z mocnym naciskiem albo druga taka świeca z rzędu. Przed wejściem bot odpuszcza wtedy wybicie.</li><li><b>Retest całej strefy:</b> gdy pozycja jest już otwarta, powrót do środka jej nie zamyka. Zamyka ją dopiero wyjście ceny drugą stroną.</li></ul>
<p>Stop działa przez cały czas, także w trakcie retestu.</p>
<p>Dwóch rzeczy wysoka ocena nie nadrobi. Order flow musi być po stronie wybicia: potrzebna jest przewaga w delcie świecy i co najmniej jedna trzecia punktów za deltę, CVD i OFI razem. Open interest musi rosnąć od chwili sprzed wybicia.</p>
<p>Wejście blokują też: ważna publikacja z USA w ciągu 15 minut, spread powyżej 0,01% ceny, arkusz z mniej niż 35% zwykłej ilości zleceń, brak świeżych danych albo zakres tak wąski, że prowizja zjada zysk.</p>
<h3>Co się dzieje z odrzuconymi</h3>
<p>Każde odrzucone i fałszywe wybicie bot śledzi jeszcze przez ${dur(CFG.timeStopBars * BAR)} i zapisuje, jaki wynik by dało. To nie są transakcje i nie zmieniają konta. W journalu, w części „Odrzucone wybicia”, widać, które powody odmowy pomagają, a które kosztują zysk.</p>
<p>Tak samo śledzi słabsze zakresy: takie, które mają od 55 do 74 punktów albo za mało dotknięć krawędzi. Gdy wybicie z nich zaliczy wszystkie testy, bot nie wchodzi, tylko zapisuje wynik na próbę. Po czasie widać, czy próg 75 punktów kosztuje zyski.</p>
<h3>3. Krótki long lub short</h3>
<p>Stop leży 0,15 ATR za drugą krawędzią strefy, więc cena może przetestować ją całą. Pozycja jest przez to mniejsza, żeby strata na stopie nadal wynosiła ok. ${String(CFG.riskPct).replace('.', ',')}% konta. Cel to co najmniej szerokość strefy i często leży bliżej niż stop, dlatego bot musi mieć rację częściej niż w połowie przypadków. Gdy zysk zrówna się z ryzykiem jeszcze przed celem, stop przechodzi na zero. Pozycja kończy się też po ${dur(CFG.timeStopBars * BAR)}. Jeśli cena jest wtedy w strefie, bot pamięta ten zakres. Po ${dur(CFG.cooldownBars * BAR)} przerwy ocenia go ponownie i jeśli konsolidacja trwa, pilnuje jej dalej. Wynik uwzględnia prowizję 0,05% za wejście i tyle samo za wyjście, ale nie poślizg ceny.</p>
<h3>Powiadomienia na telefon</h3>
<p>Bot na serwerze może wysyłać powiadomienia do darmowej aplikacji ntfy. Głośne są otwarcie i zamknięcie pozycji, zwykłe to wybicie, retest i stop na zero, a ciche to nowa konsolidacja i odrzucone wybicia. Nazwę kanału zna tylko serwer i Twój telefon.</p>
<h3>Co jest czym w 3D</h3>
<p>Kolory opisane są dla wyglądu Noc. Wygląd zmienia się w Ustawieniach.</p>
<ul><li>Złota szklana bryła to konsolidacja, złote kryształki to dotknięcia krawędzi, szare bryły to wcześniejsze konsolidacje. Pusta ramka to kandydat albo słabszy zakres, którym bot nie gra.</li><li>Sprężyna łączy cenę z górną i dolną krawędzią zakresu. Im bliżej krawędzi, tym mocniej się ściska i świeci.</li><li>Pas przy krawędzi pojawia się, gdy cena wraca po wybiciu: zielony to obroniony retest, złoty nierozstrzygnięty albo retest całej strefy, czerwony prawdziwy powrót. Kryształ zostaje na świecy, przy której zapadł wyrok.</li><li>Im grubsza świeca, tym większy wolumen. Bieżąca świeca rozjaśnia się, gdy przybywa transakcji.</li><li>Kulki lecące do ceny to transakcje: zielone kupno z dołu, czerwona sprzedaż z góry. Im większa kulka, tym więcej pieniędzy. Duża transakcja puszcza falę, a jasna fala oznacza zamknięcie świecy.</li><li>„Ostatnie 60 s” to kupno (w górę) i sprzedaż (w dół) sekunda po sekundzie.</li><li>Słupki po prawej to arkusz zleceń. Rzędy w głąb pokazują, jak wyglądał przez ostatnie 80 sekund.</li><li>Ciemne słupki na tylnej ścianie to obrót na poszczególnych cenach.</li><li>Pasy na podłodze to delta, CVD kontraktów, CVD spotu (ciemniejszy) i open interest (fioletowy).</li><li>Półprzezroczyste pola z podpisem „Odrzucony”, „Pułapka” albo „Na próbę” pokazują, co stałoby się po wejściu, którego nie było: szare trwa, zielone dałoby zysk, czerwone stratę.</li><li>Różowa brama to ważna publikacja makro. Świecąca rozeta to likwidacja: czerwona longa, zielona shorta.</li></ul>
<h3>Likwidacje</h3>
<p>Jasne belki po prawej od świec pokazują, przy jakich cenach skupiają się likwidacje: nad ceną shortów, pod ceną longów. Dłuższa belka to większe skupisko. To zawsze model, bo giełdy nie podają cen likwidacji cudzych pozycji. Mapa jest podglądem i nie wpływa na decyzje bota.</p>
<h3>Czego nie wiadomo</h3>
<p>Progi i wagi pochodzą z opisanych metod i nie były sprawdzane na historii. Nie ma więc dowodu, że ta strategia zarabia. Konto na papierze i śledzenie odrzuconych wybić są po to, żeby się przekonać.</p>
<p>${remote ? 'Strona tylko pokazuje stan bota i każdy widzi ten sam journal. Notatki przy transakcjach zapisują się wyłącznie w Twojej przeglądarce.' : 'Bot pracuje tylko wtedy, gdy karta jest otwarta. Otwartą pozycję po powrocie rozlicza według świec z czasu nieobecności.'}</p>
<h3>Źródła metod</h3>
<ul><li><a href="https://arxiv.org/abs/1011.6402" target="_blank" rel="noopener">Cont, Kukanov, Stoikov: The Price Impact of Order Book Events</a> (OFI, badane na akcjach)</li><li><a href="https://link.springer.com/doi/10.1007/s42521-019-00007-w" target="_blank" rel="noopener">Silantyev: Order flow analysis of cryptocurrency markets</a> (przepływ transakcji lepiej tłumaczy ruch niż sam arkusz)</li><li><a href="https://www.buildix.trade/blog/bitcoin-64k-66k-range-orderflow-read-july-2026" target="_blank" rel="noopener">Buildix: wybicie a open interest</a> (komentarz rynkowy, nie badanie)</li><li><a href="https://chartschool.stockcharts.com/table-of-contents/market-analysis/wyckoff-analysis-articles/wyckoff-stock-analysis" target="_blank" rel="noopener">StockCharts: metoda Wyckoffa</a></li></ul>`;
