const nf = d => new Intl.NumberFormat('pl-PL', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: 'always' });
const F = [0, 1, 2, 3, 4].map(nf);
const sign = x => (x >= 0 ? '+' : '−');
export const num = (x, d = 0) => (x < 0 ? '−' : '') + F[d].format(Math.abs(x));
export const px = x => F[0].format(x);
export const usd = x => `${sign(x)}${F[2].format(Math.abs(x))} USDT`;
export const pct = (x, d = 1) => `${sign(x)}${F[d].format(Math.abs(x))}%`;
export const btc = x => `${sign(x)}${F[Math.abs(x) < 10 ? 1 : 0].format(Math.abs(x))} BTC`;
export const big = x => x >= 1e9 ? `${F[2].format(x / 1e9)} mld $` : x >= 1e6 ? `${F[1].format(x / 1e6)} mln $` : `${F[0].format(x / 1e3)} tys. $`;
export const hm = t => new Date(t).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
export const hms = t => new Date(t).toLocaleTimeString('pl-PL');
export const dur = ms => {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
  return `${Math.floor(m / 1440)} d ${Math.floor(m % 1440 / 60)} h`;
};
export const plural = (n, one, few, many) => {
  const a = n % 10, b = n % 100;
  return `${n} ${n === 1 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many}`;
};
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
