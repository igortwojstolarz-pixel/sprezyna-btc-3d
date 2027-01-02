// Journal transakcji: statystyki, krzywa konta, szczegóły każdej transakcji, notatki, eksport CSV.
import { num, px, usd, pct, hm, dur, esc, plural } from './format.js';
import { MIN, tfOf } from './detector.js';
import { shadowStats, testPower, netR, WHY, WEAK } from './shadow.js';

const R = x => x == null || !Number.isFinite(x) ? 'brak' : `${x >= 0 ? '+' : '−'}${num(Math.abs(x), 2)} R`;
const day = t => new Date(t).toLocaleDateString('pl-PL', { day: 'numeric', month: 'short', year: 'numeric' });

export function journalStats(trades, equity) {
  const n = trades.length, win = trades.filter(t => t.usd > 0), loss = trades.filter(t => t.usd <= 0), sum = a => a.reduce((s, t) => s + t.usd, 0);
  const start = equity - sum(trades), curve = [start]; let peak = start, dd = 0;
  for (const t of trades) { const e = curve[curve.length - 1] + t.usd; curve.push(e); peak = Math.max(peak, e); dd = Math.max(dd, (peak - e) / peak * 100); }
  return { n, wins: win.length, winRate: n ? win.length / n * 100 : 0, total: sum(trades), avgR: n ? trades.reduce((s, t) => s + t.r, 0) / n : 0,
    pf: loss.length && sum(loss) < 0 ? sum(win) / -sum(loss) : null, avgWin: win.length ? sum(win) / win.length : 0, avgLoss: loss.length ? sum(loss) / loss.length : 0, dd, start, curve };
}

const f = (x, d = 2) => Number.isFinite(x) ? x.toFixed(d).replace('.', ',') : '';
const s = v => { let t = String(v ?? ''); if (/^[=+\-@\t]/.test(t)) t = `'${t}`; return `"${t.replace(/"/g, '""')}"`; };
const same = x => tfOf(x) === MIN && !!x.wide; // obecne zasady: interwał i stop za strefą
const other = x => tfOf(x) !== MIN ? `, świece ${tfOf(x)} min` : x.wide ? '' : ', stop w strefie', rule = x => s(x.wide ? 'za strefą' : 'w strefie');
const iso = t => new Date(t).toLocaleString('pl-PL');
const names = x => x.kind === 'fake' ? ['Wróciła do zakresu'] : x.why.map(id => WHY[id] ?? WEAK[id] ?? id);
const KIND = { fake: 'Fałszywe wybicie', weak: 'Słabszy zakres' };
export function shadowsCSV(list) {
  const head = ['Kiedy', 'Rodzaj', 'Kierunek', 'Powód odmowy', 'Cena wejścia', 'Stop', 'Cel', 'Wynik R po prowizji', 'Jak by się skończyło', 'Najlepszy moment R', 'Najgorszy moment R', 'Ocena wybicia', 'Ocena zakresu', 'Interwał min', 'Miejsce stopu'];
  return '\ufeff' + [head.map(s).join(';'), ...list.map(x => [s(iso(x.t)), s(KIND[x.kind] ?? 'Odrzucone'), x.dir > 0 ? 'Long' : 'Short', s(names(x).join(', ')), f(x.entry, 1), f(x.sl0, 1), f(x.tp, 1), f(x.r), s(x.reason ?? 'trwa'), f(x.best), f(x.worst), f(x.score, 0), f(x.zone?.score, 0), tfOf(x), rule(x)].join(';'))].join('\r\n');
}

export function toCSV(trades) {
  const head = ['Wejście', 'Wyjście', 'Kierunek', 'Cena wejścia', 'Cena wyjścia', 'Stop', 'Cel', 'Wielkość BTC', 'Wynik USDT', 'Wynik R', 'Prowizja USDT', 'Najlepszy moment R', 'Najgorszy moment R', 'Ocena wybicia', 'Powód wyjścia', 'Notatka', 'Interwał min', 'Miejsce stopu'];
  return '\ufeff' + [head.map(s).join(';'), ...trades.map(t => [s(iso(t.t0)), s(iso(t.t1)), t.dir > 0 ? 'Long' : 'Short', f(t.entry, 1), f(t.exit, 1), f(t.sl0, 1), f(t.tp, 1), f(t.qty, 4), f(t.usd), f(t.r), f(t.fees), f(t.mfe), f(t.mae), f(t.score, 0), s(t.reason), s(t.note), tfOf(t), rule(t)].join(';'))].join('\r\n');
}

function equitySVG(curve) {
  const W = 1000, H = 150, lo = Math.min(...curve), hi = Math.max(...curve), pad = (hi - lo) * 0.12 || 10, x = i => 6 + i / (curve.length - 1) * (W - 12), y = v => H - 8 - (v - lo + pad) / (hi - lo + 2 * pad) * (H - 16);
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Stan konta po kolejnych transakcjach"><line x1="0" x2="${W}" y1="${y(curve[0])}" y2="${y(curve[0])}" class="base"/><polyline points="${curve.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/>${curve.map((v, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="${curve.length > 60 ? 2.5 : 4.5}"><title>${i ? `Po transakcji ${i}` : 'Start'}: ${num(v, 2)} USDT</title></circle>`).join('')}</svg>`;
}

// Świece zapisane w chwili wyjścia, z konsolidacją, wejściem, stopem i celem.
function tradeSVG(t) {
  const k = t.bars; if (!k || k.length < 3) return '<p class="note">Dla tej transakcji nie zapisano świec.</p>';
  const W = 520, H = 230, RM = 128, vals = k.flatMap(b => [b[2], b[3]]).concat(t.sl0, t.tp, t.exit), lo = Math.min(...vals), hi = Math.max(...vals), y = v => 12 + (hi - v) / (hi - lo) * (H - 24), w = (W - RM) / k.length, x = i => (i + 0.5) * w;
  const step = k[1][0] - k[0][0], xt = time => { let i = k.findIndex(b => b[0] + step > time); if (i < 0) i = k.length - 1; return x(i); };
  const levels = [[t.tp, 'Cel', 'tp'], [t.entry, 'Wejście', 'en'], [t.sl0, 'Stop', 'sl']].map(([v, n, c]) => ({ v, n, c, ly: y(v) })).sort((a, b) => a.ly - b.ly);
  for (let i = 1; i < levels.length; i++) levels[i].ly = Math.max(levels[i].ly, levels[i - 1].ly + 19);
  const r = t.range, box = r ? `<rect class="rng" x="${xt(r.t0) - w / 2}" y="${y(r.top)}" width="${Math.max(2, xt(r.t1) - xt(r.t0) + w)}" height="${y(r.bottom) - y(r.top)}"/>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Wykres transakcji">${box}${k.map((b, i) => { const c = b[4] >= b[1] ? 'up' : 'dn', a = y(Math.max(b[1], b[4])), z = y(Math.min(b[1], b[4])); return `<g class="${c}"><title>${hm(b[0])}: ${px(b[4])}</title><rect x="${x(i) - 0.6}" y="${y(b[2])}" width="1.2" height="${Math.max(1, y(b[3]) - y(b[2]))}"/><rect x="${x(i) - w * 0.34}" y="${a}" width="${w * 0.68}" height="${Math.max(1, z - a)}"/></g>`; }).join('')}
  ${levels.map(l => `<line class="${l.c}" x1="${xt(t.t0)}" x2="${W - RM}" y1="${y(l.v)}" y2="${y(l.v)}"/><text x="${W - RM + 8}" y="${l.ly + 5}">${l.n} ${px(l.v)}</text>`).join('')}
  <circle class="en" cx="${xt(t.t0)}" cy="${y(t.entry)}" r="5"/><circle class="ex" cx="${xt(t.t1)}" cy="${y(t.exit)}" r="5"/></svg>`;
}

function details(t) {
  const row = ([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`;
  const plan = [['Wejście', `${px(t.entry)}, ${hm(t.t0)}`], ['Wyjście', `${px(t.exit)}, ${hm(t.t1)}`], ['Czas trwania', dur(t.t1 - t.t0)], t.sl0 && ['Stop na starcie', px(t.sl0)], t.tp && ['Cel', px(t.tp)], t.qty && ['Wielkość', `${num(t.qty, 3)} BTC`], t.fees != null && ['Prowizja', `${num(t.fees, 2)} USDT`],
    t.held > 0 && ['Obronione retesty', String(t.held)], t.mfe != null && ['Najdalej na plus', R(t.mfe)], t.mae != null && ['Najdalej na minus', R(t.mae)]].filter(Boolean);
  const tests = t.tests?.length ? `<h3>Dlaczego bot wszedł: ${num(t.score)} na 100</h3><ul class="why">${t.tests.map(x => `<li class="${x.s == null ? 'na' : x.s >= 0.6 ? 'ok' : x.s >= 0.3 ? 'mid' : 'no'}"><span>${esc(x.name)}</span><b>${esc(x.value)}</b></li>`).join('')}</ul>` : '';
  return `<div class="jd"><div>${tradeSVG(t)}<p class="note">Żółte pole to konsolidacja, pełna kropka to wejście, pusta to wyjście. Świece ${tfOf(t)} min.</p></div><div><dl>${plan.map(row).join('')}</dl>${t.ctx?.length ? `<h3>Rynek w chwili wejścia</h3><dl>${t.ctx.map(row).join('')}</dl>` : ''}</div><div>${tests}</div>
  <label>Twoja notatka<textarea rows="2" data-note="${t.t0}" placeholder="Co widziałeś, co zrobiłbyś inaczej">${esc(t.note ?? '')}</textarea></label></div>`;
}

export class Journal {
  constructor(root, bot, sim) {
    Object.assign(this, { root, bot, sim, filter: 'all', tab: 'trades', open: new Set() });
    root.addEventListener('click', e => {
      const tab = e.target.closest('[data-tab]'); if (tab) { this.tab = tab.dataset.tab; return this.render(true); }
      const f = e.target.closest('[data-f]'), r = e.target.closest('[data-t]');
      if (f) { this.filter = f.dataset.f; this.render(true); } else if (r) { const k = +r.dataset.t; this.open.has(k) ? this.open.delete(k) : this.open.add(k); this.render(true); } else if (e.target.closest('[data-csv]')) this.download();
    });
    root.addEventListener('input', e => { const k = e.target.dataset.note; if (!k) return; const t = bot.trades.find(x => x.t0 === +k); if (t) { t.note = e.target.value.slice(0, 2000); bot.save(); } });
  }
  download() {
    const g = this.tab === 'shadows', a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([g ? shadowsCSV(this.bot.shadows) : toCSV(this.bot.trades)], { type: 'text/csv;charset=utf-8' }));
    a.download = `${this.sim ? 'symulacja' : g ? 'odrzucone' : 'journal'}-btc.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  // Przerysowuje tylko przy zmianie listy, żeby nie zgubić pisanej notatki.
  tabs() {
    const n = this.bot.shadows?.length ?? 0;
    return `<div class="jtabs" role="group" aria-label="Część journala">${[['trades', `Transakcje (${this.bot.trades.length})`], ['shadows', `Odrzucone wybicia (${n})`]].map(([k, t]) => `<button data-tab="${k}" aria-pressed="${k === this.tab}">${t}</button>`).join('')}</div>`;
  }
  // Co stało się po wybiciach, w które bot nie wszedł.
  shadows() {
    const { bot } = this, all = bot.shadows ?? [], now = all.filter(same), S = shadowStats(now), sim = this.sim ? '<p class="simnote">To wpisy z symulacji. Znikną po zamknięciu strony.</p>' : '';
    const head = `<h2>Journal: odrzucone wybicia</h2>${this.tabs()}${sim}<p>Bot śledzi każde wybicie, w które nie wszedł, i liczy, jaki wynik by dało. Minus oznacza, że odmowa oszczędziła stratę. To nie są transakcje i nie zmieniają konta.</p>`;
    if (bot.old) return `${head}<p class="note">Bot na serwerze ma jeszcze starszą wersję, bez tej funkcji. Zacznie zbierać dane po aktualizacji serwera.</p>`;
    if (!all.length) return `${head}<p class="note">Jeszcze nic tu nie ma. Pierwszy wpis pojawi się po pierwszym odrzuconym albo fałszywym wybiciu.</p>`;
    const cls = x => x > 0 ? 'pos' : 'neg', avg = g => g.n ? R(g.avg) : 'brak', done = g => g.n ? `${plural(g.n - g.wins, 'słuszna odmowa', 'słuszne odmowy', 'słusznych odmów')} z ${g.n}` : 'czekam na wyniki', stat = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
    const T = bot.trades.filter(same), tr = T.length ? R(T.reduce((a, t) => a + t.r, 0) / T.length) : 'brak transakcji', total = S.reject.n + T.length;
    const table = (head, list) => `<div class="tablewrap"><table><tr><th>${head}</th><th class="r">Ile razy</th><th class="r">Bez odmowy średnio</th><th class="r">Słuszne odmowy</th></tr>${list.map(w => `<tr><td>${w.name}</td><td class="r">${w.n}</td><td class="r ${cls(w.avg)}">${R(w.avg)}</td><td class="r">${w.n - w.wins} z ${w.n}</td></tr>`).join('')}</table></div>`;
    const why = S.why.length ? `<h3>Które powody odmowy pomagają</h3>${table('Powód', S.why)}` : '';
    const weak = `<h3>Czy próg 75 punktów kosztuje zyski</h3><p class="note">Słabsze zakresy, których wybicie zaliczyło wszystkie testy. Bot wszedłby w nie tylko przy łagodniejszym progu. Średnia na plusie oznacza stracone zyski.${S.weak.n ? '' : ' Jeszcze żaden się nie rozstrzygnął.'}</p>${S.weak.n ? table('Zakres', S.bands) : ''}`;
    const P = testPower(T, now).filter(p => p.pass.n + p.fail.n).sort((a, b) => (b.pass.n && b.fail.n ? b.pass.avg - b.fail.avg : -99) - (a.pass.n && a.fail.n ? a.pass.avg - a.fail.avg : -99));
    const power = P.length ? `<h3>Które testy odróżniają dobre wybicia od złych</h3><p class="note">Transakcje i odmowy razem. Test działa, gdy zaliczone wybicia mają wyraźnie lepszy średni wynik niż niezaliczone.</p><div class="tablewrap"><table><tr><th>Test</th><th class="r">Zaliczony</th><th class="r">Niezaliczony</th><th class="r">Różnica</th></tr>${P.map(p => `<tr><td>${esc(p.name)}</td><td class="r">${avg(p.pass)} (${p.pass.n})</td><td class="r">${avg(p.fail)} (${p.fail.n})</td><td class="r">${p.pass.n && p.fail.n ? R(p.pass.avg - p.fail.avg) : 'za mało'}</td></tr>`).join('')}</table></div>` : '';
    return `${head}<dl class="jstats">${stat('Odrzucone, średnio', avg(S.reject))}${stat('Odrzucone', done(S.reject))}${stat('Fałszywe, średnio', avg(S.fake))}${stat('Fałszywe', done(S.fake))}${stat('Słabsze zakresy, średnio', avg(S.weak))}${stat('Słabsze zakresy', done(S.weak))}${stat('Prawdziwe transakcje, średnio', tr)}${stat('Jeszcze śledzone', S.open)}</dl>
      ${total < 100 ? `<p class="note">Masz ${plural(total, 'oceniony przypadek', 'ocenione przypadki', 'ocenionych przypadków')}. Poniżej około 100 te różnice są jeszcze głównie przypadkiem.</p>` : ''}${all.length > now.length || bot.trades.length > T.length ? `<p class="note">Statystyki liczą tylko obecne zasady: świece ${MIN} min i stop za strefą. Starsze wpisy zostają na liście z dopiskiem.</p>` : ''}${why}${weak}${power}
      <div class="jbar"><h3>Wszystkie wpisy</h3><button data-csv>Pobierz CSV</button></div>
      <div class="jlist">${[...all].reverse().slice(0, 100).map(x => { const r = x.r ?? netR(x, bot.m.price); return `<article class="jrow"><span>${day(x.t)}, ${hm(x.t)}</span><b>${x.dir > 0 ? 'Long' : 'Short'}</b><span>${px(x.entry)} → ${x.exit == null ? 'trwa' : px(x.exit)}</span><span class="why1">${esc(names(x).join(', '))}${x.zone ? ` (zakres ${x.zone.score}/100)` : ''}${x.reason ? `. Wyjście: ${esc(x.reason)}` : ''}${other(x)}</span><b class="${x.r == null ? '' : cls(r)}">${R(r)}</b><span>${x.r == null ? 'na razie' : r > 0 ? 'szkoda' : 'słusznie'}</span></article>`; }).join('')}</div>`;
  }
  render(force) {
    const { bot } = this, all = bot.trades, g = this.tab === 'shadows', sh = bot.shadows ?? [], key = `${this.tab}|${all.length}|${all[all.length - 1]?.t1}|${bot.equity}|${sh.length}${g ? `|${sh.filter(x => x.r != null).length}|${bot.old}` : ''}`;
    if (!force && key === this.key) return; this.key = key;
    if (g) { this.root.innerHTML = this.shadows(); return; }
    if (!all.length) { this.root.innerHTML = `<h2>Journal transakcji</h2>${this.tabs()}<p>Jeszcze nie ma zamkniętych transakcji. Po każdej zapisze się tu wykres, powód wejścia i wyjścia, wynik, stan rynku i miejsce na Twoją notatkę.</p>${this.sim ? '<p>W symulacji pierwsza pojawi się po około dwóch minutach.</p>' : '<p>Żeby zobaczyć przykładowy wpis, włącz <a href="?symulacja">symulację</a> i poczekaj około dwóch minut.</p>'}`; return; }
    const s = journalStats(all, bot.equity), F = { all: ['Wszystkie', () => true], win: ['Zyskowne', t => t.usd > 0], loss: ['Stratne', t => t.usd <= 0], long: ['Longi', t => t.dir > 0], short: ['Shorty', t => t.dir < 0] };
    const list = all.filter(F[this.filter][1]).reverse(), stat = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
    this.root.innerHTML = `<h2>Journal transakcji</h2>${this.tabs()}${this.sim ? '<p class="simnote">To wpisy z symulacji. Znikną po zamknięciu strony i nie mieszają się z prawdziwym journalem.</p>' : ''}
      <dl class="jstats">${stat('Wynik', usd(s.total))}${stat('Na plus', `${s.wins} z ${s.n} (${num(s.winRate)}%)`)}${stat('Średnio na transakcję', R(s.avgR))}${stat('Zyski do strat', s.pf == null ? 'brak strat' : num(s.pf, 2))}${stat('Średni zysk', s.wins ? usd(s.avgWin) : 'brak')}${stat('Średnia strata', s.n - s.wins ? usd(s.avgLoss) : 'brak')}${stat('Największe obsunięcie', `${num(s.dd, 2)}%`)}</dl>
      <figure class="eq"><figcaption>Stan konta: ${num(s.start, 2)} → ${num(bot.equity, 2)} USDT</figcaption>${equitySVG(s.curve)}</figure>
      ${s.n < 30 ? `<p class="note">Przy ${s.n} z minimum około 30 transakcji te liczby są jeszcze głównie przypadkiem.</p>` : ''}
      <div class="jbar"><div role="group" aria-label="Filtr transakcji">${Object.entries(F).map(([k, [n]]) => `<button data-f="${k}" aria-pressed="${k === this.filter}">${n}</button>`).join('')}</div><button data-csv>Pobierz CSV</button></div>
      <div class="jlist">${list.map(t => { const o = this.open.has(t.t0); return `<article><button class="jrow" data-t="${t.t0}" aria-expanded="${o}"><span>${day(t.t0)}, ${hm(t.t0)}</span><b>${t.dir > 0 ? 'Long' : 'Short'}</b><span>${px(t.entry)} → ${px(t.exit)}</span><span class="why1">${esc(t.reason)}${other(t)}${t.note ? ', jest notatka' : ''}</span><b class="${t.usd > 0 ? 'pos' : 'neg'}">${usd(t.usd)}</b><span>${R(t.r)}</span></button>${o ? details(t) : ''}</article>`; }).join('') || '<p class="note">Brak transakcji w tym filtrze.</p>'}</div>`;
  }
}
