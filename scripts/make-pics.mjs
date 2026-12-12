// Generates the built-in pictures (public/img/pics/*.svg) used when a service or product has no photo of its own.
// Flat, high-contrast drawings so staff who don't read can pick by picture. Run: node scripts/make-pics.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'img', 'pics');
fs.mkdirSync(OUT, { recursive: true });

const BG = { car: '#EAF0F7', wash: '#DDF3F8', tires: '#E9EDF2', oil: '#FCEFD9', electric: '#E3ECFD', accessories: '#FCE4EF', cafe: '#F3EADF', other: '#EEF0F3' };
const INK = '#1E293B', GLASS = '#BFE3F5', TYRE = '#1F2937', RIM = '#CBD5E1';
const svg = (bg, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="22" fill="${bg}"/>${body}</svg>`;
const wheel = (x, y = 84, r = 9) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${TYRE}"/><circle cx="${x}" cy="${y}" r="${r * 0.45}" fill="${RIM}"/>`;
const shadow = (w = 92) => `<ellipse cx="60" cy="94" rx="${w / 2}" ry="3.5" fill="#000" opacity=".12"/>`;

// side-view cars, sized so small → truck read as clearly different
const CARS = {
  small: { body: 'M28 82 L28 71 Q29 65 37 64 L45 53 Q48 49 53 49 L74 49 Q80 49 84 55 L90 64 Q93 65 93 71 L93 82 Z', glass: 'M47 63 L54 53 L62 53 L62 63 Z M66 63 L66 53 L73 53 Q77 53 79 57 L83 63 Z', wheels: [42, 80], w: 70, color: '#E11D48' },
  sedan: { body: 'M12 82 L12 71 Q13 65 22 64 L37 62 L48 50 Q51 47 56 47 L74 47 Q80 47 84 52 L92 62 L101 63 Q108 65 108 71 L108 82 Z', glass: 'M41 62 L50 52 L60 52 L60 62 Z M64 62 L64 52 L74 52 Q78 52 81 56 L86 62 Z', wheels: [31, 89], w: 98, color: '#2563EB' },
  suv: { body: 'M12 82 L12 62 Q12 57 18 56 L28 55 L37 39 Q39 36 44 36 L97 36 Q103 36 104 42 L107 56 Q108 58 108 62 L108 82 Z', glass: 'M33 55 L41 41 L58 41 L58 55 Z M62 55 L62 41 L79 41 L79 55 Z M83 55 L83 41 L97 41 Q100 41 100 45 L101 55 Z', wheels: [31, 89], w: 98, color: '#0F766E', r: 10.5 },
  van: { body: 'M8 82 L8 50 Q8 44 14 40 L27 31 Q30 29 35 29 L106 29 Q112 29 112 35 L112 82 Z', glass: 'M14 50 L14 46 L28 36 L40 36 L40 50 Z M45 50 L45 36 L67 36 L67 50 Z M71 50 L71 36 L93 36 L93 50 Z', wheels: [27, 93], w: 104, color: '#7C3AED', r: 10.5 },
  truck: { body: 'M6 82 L6 64 Q6 59 12 58 L22 57 L30 41 Q32 38 37 38 L57 38 Q61 38 61 43 L61 60 L113 60 L113 82 Z', glass: 'M27 57 L34 44 L55 44 L55 57 Z', wheels: [25, 94], w: 106, color: '#B45309', r: 10.5, extra: '<rect x="64" y="55" width="49" height="6" rx="2" fill="#7C2D12" opacity=".35"/>' },
};
const car = (k, { dx = 0, dy = 0, s = 1, color } = {}) => {
  const c = CARS[k];
  return `<g transform="translate(${dx} ${dy}) scale(${s})"><path d="${c.body}" fill="${color || c.color}"/>${c.extra || ''}<path d="${c.glass}" fill="${GLASS}"/><rect x="${k === 'van' ? 104 : 100}" y="${k === 'suv' || k === 'van' ? 58 : 66}" width="6" height="4" rx="1.5" fill="#FDE68A"/>${c.wheels.map((x) => wheel(x, 84, c.r || 9)).join('')}</g>`;
};
const drop = (x, y, s = 1, c = '#0EA5E9') => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 -9 C4 -3 6 0 6 3 A6 6 0 0 1 -6 3 C-6 0 -4 -3 0 -9 Z" fill="${c}"/>`;
const sparkle = (x, y, s = 1, c = '#F59E0B') => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 -8 L2 -2 L8 0 L2 2 L0 8 L-2 2 L-8 0 L-2 -2 Z" fill="${c}"/>`;
const seat = (x, y, s = 1, c = '#475569') => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-10 -30 Q-12 -32 -9 -34 L2 -34 Q6 -34 5 -30 L0 0 L-14 0 Z" fill="${c}"/><path d="M-16 0 L14 0 Q18 0 18 4 L18 8 L-18 8 Q-20 8 -20 5 L-20 4 Q-20 0 -16 0 Z" fill="${c}"/><rect x="-8" y="-42" width="12" height="7" rx="3" fill="${c}"/><rect x="-6" y="8" width="4" height="10" fill="${c}"/></g>`;
const tyre = (x, y, r = 30) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${TYRE}"/>${Array.from({ length: 12 }, (_, i) => { const a = (i / 12) * Math.PI * 2; return `<rect x="${x - 2.5}" y="${y - r - 1}" width="5" height="7" rx="1" fill="#374151" transform="rotate(${(a * 180) / Math.PI} ${x} ${y})"/>`; }).join('')}<circle cx="${x}" cy="${y}" r="${r * 0.55}" fill="${RIM}"/><circle cx="${x}" cy="${y}" r="${r * 0.18}" fill="#94A3B8"/>${[0, 72, 144, 216, 288].map((d) => `<rect x="${x - 2}" y="${y - r * 0.5}" width="4" height="${r * 0.32}" rx="2" fill="#94A3B8" transform="rotate(${d} ${x} ${y})"/>`).join('')}`;

const PICS = {
  // car sizes
  'car-small': svg(BG.car, shadow(70) + car('small')),
  'car-sedan': svg(BG.car, shadow(98) + car('sedan')),
  'car-suv': svg(BG.car, shadow(98) + car('suv')),
  'car-van': svg(BG.car, shadow(104) + car('van')),
  'car-truck': svg(BG.car, shadow(106) + car('truck')),
  // wash
  'wash-ext': svg(BG.wash, shadow() + car('sedan', { dy: 8 }) + drop(30, 30) + drop(50, 20, 1.2) + drop(72, 28) + drop(92, 18, 1.1) + `<circle cx="20" cy="50" r="5" fill="#fff" opacity=".9"/><circle cx="102" cy="44" r="4" fill="#fff" opacity=".9"/>`),
  'wash-int': svg(BG.wash, seat(58, 82, 1.35, '#0E7490') + sparkle(90, 34, 1.1) + sparkle(28, 40, 0.8) + `<path d="M84 86 L100 70 L104 74 L88 90 Z" fill="#475569"/><rect x="78" y="86" width="14" height="6" rx="3" fill="#475569"/>`),
  'wash-full': svg(BG.wash, shadow() + car('sedan', { dy: 10, s: 1 }) + drop(26, 26) + drop(44, 18, 1.1) + seat(86, 46, 0.62, '#0E7490') + sparkle(102, 18, 0.8)),
  'wash-vip': svg(BG.wash, shadow() + car('sedan', { dy: 8, color: '#111827' }) + sparkle(28, 26, 1.3) + sparkle(60, 16, 1) + sparkle(94, 28, 1.4) + `<path d="M48 34 L54 26 L60 32 L66 26 L72 34 Z" fill="#F59E0B"/>`),
  'engine': svg(BG.wash, `<rect x="30" y="44" width="56" height="38" rx="6" fill="#475569"/><rect x="38" y="34" width="40" height="12" rx="3" fill="#64748B"/>${[42, 52, 62, 72].map((x) => `<rect x="${x}" y="26" width="6" height="10" rx="2" fill="#94A3B8"/>`).join('')}<rect x="86" y="52" width="12" height="20" rx="3" fill="#64748B"/><rect x="18" y="56" width="12" height="14" rx="3" fill="#64748B"/>` + drop(96, 30, 1.1) + drop(24, 36)),
  'tire-shine': svg(BG.wash, tyre(56, 64, 32) + sparkle(96, 28, 1.4) + sparkle(22, 26, 1)),
  'steam': svg(BG.wash, seat(52, 90, 1.3, '#0E7490') + `<g fill="none" stroke="#94A3B8" stroke-width="5" stroke-linecap="round"><path d="M82 70 q-8 -10 0 -20 q8 -10 0 -20"/><path d="M98 74 q-8 -10 0 -20 q8 -10 0 -20"/></g>`),
  'freshener': svg(BG.accessories, `<line x1="60" y1="14" x2="60" y2="30" stroke="#475569" stroke-width="3"/><path d="M60 28 L84 62 L72 62 L90 88 L30 88 L48 62 L36 62 Z" fill="#16A34A"/><rect x="54" y="88" width="12" height="10" fill="#15803D"/>`),
  'bottle': svg(BG.wash, `<rect x="44" y="40" width="34" height="58" rx="8" fill="#0891B2"/><rect x="52" y="26" width="18" height="16" rx="3" fill="#0E7490"/><rect x="56" y="18" width="10" height="10" rx="2" fill="#475569"/><rect x="48" y="58" width="26" height="18" rx="3" fill="#fff" opacity=".85"/>` + drop(90, 40, 1.1)),
  // tires
  'tire': svg(BG.tires, tyre(60, 62, 36)),
  'tire-fix': svg(BG.tires, tyre(54, 64, 32) + `<path d="M86 22 L100 36 L80 56 L66 42 Z" fill="#64748B"/><rect x="62" y="40" width="10" height="20" rx="2" fill="#94A3B8" transform="rotate(45 67 50)"/>`),
  'balance': svg(BG.tires, tyre(52, 62, 32) + `<rect x="88" y="40" width="16" height="10" rx="2" fill="#64748B"/><rect x="88" y="54" width="16" height="10" rx="2" fill="#64748B"/><rect x="88" y="68" width="16" height="10" rx="2" fill="#64748B"/>`),
  'nitrogen': svg(BG.tires, tyre(50, 66, 30) + `<circle cx="90" cy="38" r="18" fill="#fff" stroke="#16A34A" stroke-width="4"/><text x="90" y="45" font-family="Arial" font-weight="700" font-size="17" text-anchor="middle" fill="#16A34A">N₂</text>`),
  'alignment': svg(BG.tires, `<rect x="46" y="22" width="28" height="76" rx="12" fill="#475569"/>${[[36, 34], [76, 34], [36, 78], [76, 78]].map(([x, y]) => `<rect x="${x}" y="${y - 10}" width="8" height="20" rx="3" fill="${TYRE}"/>`).join('')}<g stroke="#F59E0B" stroke-width="3" stroke-dasharray="5 4"><line x1="40" y1="8" x2="40" y2="112"/><line x1="80" y1="8" x2="80" y2="112"/></g>`),
  'lead': svg(BG.tires, [[30, 50], [52, 50], [74, 50], [41, 68], [63, 68]].map(([x, y]) => `<rect x="${x}" y="${y}" width="18" height="14" rx="3" fill="#64748B"/><rect x="${x + 3}" y="${y + 3}" width="12" height="3" rx="1.5" fill="#94A3B8"/>`).join('') + `<text x="60" y="104" font-family="Arial" font-weight="700" font-size="14" text-anchor="middle" fill="#475569">KG</text>`),
  // oil
  'oil': svg(BG.oil, `<path d="M36 38 L72 38 L84 50 L84 98 Q84 102 80 102 L40 102 Q36 102 36 98 Z" fill="#D97706"/><rect x="66" y="24" width="14" height="16" rx="3" fill="#92400E"/><rect x="44" y="60" width="32" height="24" rx="4" fill="#FEF3C7"/><path d="M52 72 q8 -12 16 0" stroke="#D97706" stroke-width="4" fill="none"/>` + drop(98, 48, 1.4, '#B45309')),
  'filter': svg(BG.oil, `<rect x="34" y="30" width="52" height="66" rx="10" fill="#1D4ED8"/><rect x="34" y="30" width="52" height="12" rx="6" fill="#1E3A8A"/>${[48, 56, 64, 72, 80].map((y) => `<rect x="40" y="${y}" width="40" height="3" rx="1.5" fill="#93C5FD"/>`).join('')}<circle cx="60" cy="24" r="6" fill="#475569"/>`),
  'grease': svg(BG.oil, `<ellipse cx="60" cy="44" rx="30" ry="9" fill="#92400E"/><path d="M30 44 L30 88 Q30 98 60 98 Q90 98 90 88 L90 44 Q90 53 60 53 Q30 53 30 44 Z" fill="#D97706"/><ellipse cx="60" cy="40" rx="22" ry="6" fill="#FCD34D"/><text x="60" y="82" font-family="Arial" font-weight="700" font-size="14" text-anchor="middle" fill="#fff">KG</text>`),
  'check': svg(BG.oil, `<rect x="32" y="24" width="56" height="74" rx="8" fill="#fff" stroke="#D97706" stroke-width="4"/><rect x="48" y="18" width="24" height="12" rx="4" fill="#D97706"/>${[44, 60, 76].map((y) => `<path d="M42 ${y} l5 5 l9 -10" stroke="#16A34A" stroke-width="4" fill="none" stroke-linecap="round"/><rect x="62" y="${y - 2}" width="18" height="4" rx="2" fill="#CBD5E1"/>`).join('')}`),
  // electric
  'battery': svg(BG.electric, `<rect x="24" y="40" width="72" height="54" rx="8" fill="#1F2937"/><rect x="34" y="30" width="14" height="12" rx="2" fill="#DC2626"/><rect x="72" y="30" width="14" height="12" rx="2" fill="#2563EB"/><path d="M62 50 L48 70 L58 70 L54 86 L72 62 L62 62 Z" fill="#FACC15"/>`),
  'computer': svg(BG.electric, `<rect x="22" y="28" width="76" height="50" rx="6" fill="#1E293B"/><rect x="28" y="34" width="64" height="38" rx="3" fill="#60A5FA"/><path d="M34 62 L46 50 L56 58 L70 42 L86 54" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round"/><rect x="14" y="80" width="92" height="8" rx="4" fill="#334155"/>`),
  'electric': svg(BG.electric, `<path d="M66 14 L34 66 L56 66 L48 106 L86 50 L62 50 Z" fill="#2563EB"/>`),
  'ac': svg(BG.electric, `<g stroke="#0EA5E9" stroke-width="7" stroke-linecap="round">${[0, 60, 120].map((d) => `<line x1="60" y1="20" x2="60" y2="100" transform="rotate(${d} 60 60)"/>`).join('')}</g><circle cx="60" cy="60" r="9" fill="#fff" stroke="#0EA5E9" stroke-width="5"/>`),
  'bulb': svg(BG.electric, `<circle cx="60" cy="50" r="26" fill="#FACC15"/><rect x="48" y="72" width="24" height="18" rx="4" fill="#64748B"/><rect x="52" y="90" width="16" height="8" rx="3" fill="#475569"/>`),
  'part': svg(BG.electric, `<g fill="#64748B">${Array.from({ length: 8 }, (_, i) => `<rect x="54" y="18" width="12" height="18" rx="3" transform="rotate(${i * 45} 60 60)"/>`).join('')}</g><circle cx="60" cy="60" r="30" fill="#64748B"/><circle cx="60" cy="60" r="12" fill="${BG.electric}"/>`),
  // accessories
  'screen': svg(BG.accessories, `<rect x="16" y="30" width="88" height="56" rx="8" fill="#1F2937"/><rect x="22" y="36" width="76" height="44" rx="4" fill="#38BDF8"/><circle cx="60" cy="58" r="12" fill="#fff" opacity=".9"/><path d="M56 51 L67 58 L56 65 Z" fill="#38BDF8"/><rect x="50" y="86" width="20" height="10" fill="#334155"/>`),
  'camera': svg(BG.accessories, `<rect x="24" y="40" width="72" height="46" rx="10" fill="#1F2937"/><circle cx="60" cy="63" r="17" fill="#475569"/><circle cx="60" cy="63" r="10" fill="#0EA5E9"/><rect x="40" y="32" width="18" height="10" rx="3" fill="#1F2937"/><circle cx="86" cy="50" r="3" fill="#EF4444"/>`),
  'tint': svg(BG.accessories, `<path d="M18 86 L36 40 Q38 34 46 34 L88 34 Q96 34 98 40 L104 86 Z" fill="#1F2937"/><path d="M28 80 L42 44 L84 44 L94 80 Z" fill="#475569"/><path d="M30 80 L42 48 L54 48 L40 80 Z" fill="#fff" opacity=".18"/>`),
  'seat-cover': svg(BG.accessories, seat(60, 88, 1.45, '#DB2777')),
  'mats': svg(BG.accessories, `<path d="M30 26 L70 26 Q76 26 76 32 L80 96 Q80 100 76 100 L34 100 Q30 100 30 96 Z" fill="#374151"/>${[40, 54, 68, 82].map((y) => `<rect x="38" y="${y}" width="34" height="5" rx="2.5" fill="#6B7280"/>`).join('')}<path d="M84 46 L98 46 Q102 46 102 50 L102 96 Q102 100 98 100 L84 100 Z" fill="#4B5563"/>`),
  'sensor': svg(BG.accessories, `<rect x="14" y="64" width="92" height="24" rx="12" fill="#475569"/>${[34, 60, 86].map((x) => `<circle cx="${x}" cy="76" r="6" fill="#1F2937"/>`).join('')}<g fill="none" stroke="#DB2777" stroke-width="4" stroke-linecap="round"><path d="M44 50 q16 -14 32 0"/><path d="M36 38 q24 -22 48 0"/></g>`),
  'phone-holder': svg(BG.accessories, `<rect x="42" y="20" width="36" height="64" rx="7" fill="#1F2937"/><rect x="46" y="26" width="28" height="50" rx="3" fill="#A5B4FC"/><path d="M34 44 L34 80 Q34 88 42 88 L78 88 Q86 88 86 80 L86 44" stroke="#DB2777" stroke-width="6" fill="none"/><rect x="54" y="88" width="12" height="18" rx="3" fill="#475569"/>`),
  'accessory': svg(BG.accessories, `<circle cx="60" cy="60" r="34" fill="none" stroke="#DB2777" stroke-width="10"/><circle cx="60" cy="60" r="10" fill="#DB2777"/><g stroke="#DB2777" stroke-width="8"><line x1="60" y1="60" x2="30" y2="60"/><line x1="60" y1="60" x2="90" y2="60"/><line x1="60" y1="60" x2="60" y2="92"/></g>`),
  // other
  'cup': svg(BG.cafe, `<path d="M30 40 L84 40 L78 94 Q77 100 70 100 L44 100 Q37 100 36 94 Z" fill="#92400E"/><path d="M84 50 Q100 50 98 64 Q96 76 80 76" stroke="#92400E" stroke-width="6" fill="none"/><g fill="none" stroke="#A8A29E" stroke-width="4" stroke-linecap="round"><path d="M48 32 q-5 -8 0 -16"/><path d="M62 32 q-5 -8 0 -16"/></g>`),
  'box': svg(BG.other, `<path d="M60 20 L96 38 L96 82 L60 100 L24 82 L24 38 Z" fill="#CBD5E1"/><path d="M60 20 L96 38 L60 56 L24 38 Z" fill="#E2E8F0"/><path d="M60 56 L60 100" stroke="#94A3B8" stroke-width="3"/>`),
  'wrench': svg(BG.other, `<path d="M84 22 a18 18 0 0 0 -22 24 L26 82 a6 6 0 0 0 0 9 l3 3 a6 6 0 0 0 9 0 L74 58 a18 18 0 0 0 24 -22 l-12 12 l-10 -2 l-2 -10 Z" fill="#475569"/>`),
};

for (const [name, body] of Object.entries(PICS)) fs.writeFileSync(path.join(OUT, name + '.svg'), body);
console.log(Object.keys(PICS).length, 'pictures →', OUT);
