// Wersje wyglądu. `css` trafia do zmiennych strony, `scene` do sceny 3D, `bloom` to siła poświaty (0 = bez).
export const LOOKS = {
  noc: {
    name: 'Noc', bloom: 0.55, dark: true,
    css: { ink: '#e9effa', inv: '#0d1424', on: '#0d1424', onsell: '#0d1424', soft: '#97a6c0', line: '#26334c', paper: '#111a2c', stage: '#0b1221', field: '#0b1221', track: '#223050', buy: '#35d6a8', sell: '#ff6a7e', range: '#ffc24b', macro: '#ea7ad8', oi: '#978bff' },
    scene: { buy: '#22c997', sell: '#ff4f68', range: '#ffb938', oi: '#7a6bff', cvd: '#3d9bff', spot: '#27638f', macro: '#dd5fca', ink: '#e9effa', fog: '#0b1221', floor: '#0d1628', mute: '#5b6e90', wall: '#2a3a5a', liq: '#c3d2ee' },
  },
  zar: {
    name: 'Żar', bloom: 0.45, cut: 1.15, dark: true,
    css: { ink: '#f8eddf', inv: '#1b1310', on: '#1b1310', onsell: '#1b1310', soft: '#b7a291', line: '#3d2e27', paper: '#201815', stage: '#160f0d', field: '#160f0d', track: '#3b2b24', buy: '#f2d7a0', sell: '#ff6b38', range: '#55d3c8', macro: '#ff86bd', oi: '#b592ff' },
    scene: { buy: '#f0cf8e', sell: '#ff4a14', range: '#3fc9bd', oi: '#8d62f0', cvd: '#c46a3c', spot: '#6d4231', macro: '#f0629f', ink: '#f8eddf', fog: '#160f0d', floor: '#1a1210', mute: '#7d675a', wall: '#40302a', liq: '#dcc7b4' },
  },
  dzien: {
    name: 'Dzień', bloom: 0, dark: false,
    css: { ink: '#171b30', inv: '#ffffff', on: '#ffffff', onsell: '#ffffff', soft: '#5f667f', line: '#dfe3ee', paper: '#ffffff', stage: '#f1f4fb', field: '#ffffff', track: '#e6eaf4', buy: '#00825a', sell: '#d9263f', range: '#ffb91f', macro: '#b02fb8', oi: '#5452e8' },
    scene: { buy: '#00b67a', sell: '#ff3d57', range: '#ffae00', oi: '#6a66ff', cvd: '#2f86f6', spot: '#a5c9fb', macro: '#c23bc9', ink: '#171b30', fog: '#f1f4fb', floor: '#e6ebf6', mute: '#a3abc2', wall: '#c9d2e6', liq: '#39415f' },
  },
};
export const DEFAULT = 'noc';
export function paint(id) {
  const k = LOOKS[id] ? id : DEFAULT, t = LOOKS[k], st = document.documentElement.style;
  for (const [n, v] of Object.entries(t.css)) st.setProperty(`--${n}`, v);
  st.colorScheme = t.dark ? 'dark' : 'light';
  return k;
}
