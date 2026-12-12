// The café knowledge the system-builder agent draws from: ingredients with Amman wholesale costs, and drinks / food with real
// recipes, options and specialty-café prices (Abdoun level = factor 1.0; the planner scales them for the area).
// A café menu is assembled from this library according to what the owner wrote — never copied from another café.

export const CATS = {
  espresso: { name: 'قهوة إسبريسو', icon: 'coffee', color: '#7C2D12', words: ['اسبريسو', 'إسبريسو', 'اسبرسو', 'قهوه ساخنه', 'مشروبات ساخنه'] },
  specialty: { name: 'قهوة مختصة — فلتر', icon: 'coffee', color: '#92400E', words: ['مختصه', 'فلتر', 'specialty', 'تقطير', 'بور اوفر'] },
  cold: { name: 'مشروبات باردة', icon: 'droplet', color: '#0891B2', words: ['بارده', 'مثلج', 'مثلجه', 'ايس', 'مشروبات بارده'] },
  tea: { name: 'شاي ومشروبات ساخنة', icon: 'coffee', color: '#B45309', words: ['شاي', 'مشروبات ساخنه', 'اعشاب'] },
  sweets: { name: 'حلويات', icon: 'sparkle', color: '#DB2777', words: ['حلويات', 'حلو', 'كيك', 'ديزرت', 'تحليه'] },
  breakfast: { name: 'فطور وسندويشات', icon: 'box', color: '#65A30D', words: ['فطور', 'سندويش', 'سندويشات', 'ساندويش', 'وجبات خفيفه', 'بريكفاست'] },
  beans: { name: 'حبوب قهوة للبيع', icon: 'tag', color: '#78350F', words: ['حبوب', 'بالكيلو', 'مطحون', 'مطحونه', 'محمص', 'تحميص', 'روستري', 'نبيع قهوه'] },
  ready: { name: 'مشروبات جاهزة', icon: 'box', color: '#059669', words: [] },
};

// [name, unit, cost per unit (JOD), reorder level]
export const INGREDIENTS = {
  esp_beans: ['حبوب إسبريسو (خلطة البيت)', 'غم', 0.022, 2500],
  filter_beans: ['حبوب فلتر مختصة', 'غم', 0.032, 1500],
  milk: ['حليب طازج', 'مل', 0.0009, 10000],
  oat: ['حليب شوفان', 'مل', 0.0034, 3000],
  almond: ['حليب لوز', 'مل', 0.0038, 2000],
  condensed: ['حليب مكثف محلى', 'مل', 0.0055, 1000],
  sugar: ['سكر', 'غم', 0.001, 2000],
  choc: ['صوص شوكولاتة', 'مل', 0.008, 800],
  caramel: ['سيروب كراميل', 'مل', 0.009, 600],
  vanilla: ['سيروب فانيلا', 'مل', 0.009, 600],
  hazelnut: ['سيروب بندق', 'مل', 0.009, 600],
  ice: ['ثلج', 'غم', 0.0002, 6000],
  cup_s: ['كوب ورقي صغير 8oz', 'قطعة', 0.045, 200],
  cup_l: ['كوب ورقي كبير 12oz', 'قطعة', 0.065, 250],
  cup_cold: ['كوب بلاستيك بارد 16oz', 'قطعة', 0.08, 200],
  lid: ['غطاء كوب', 'قطعة', 0.018, 300],
  filter_paper: ['ورق فلتر', 'قطعة', 0.05, 100],
  matcha: ['ماتشا', 'غم', 0.14, 150],
  cocoa: ['كاكاو ساخن', 'غم', 0.014, 600],
  tea_bag: ['شاي أكياس فاخر', 'كيس', 0.06, 100],
  karak_mix: ['خلطة كرك (شاي وهيل وزعفران)', 'غم', 0.03, 300],
  arabic: ['قهوة عربية مع هيل', 'غم', 0.022, 500],
  turkish: ['قهوة تركية', 'غم', 0.018, 600],
  mint: ['نعنع طازج', 'غم', 0.012, 150],
  lime: ['ليمون', 'غم', 0.0025, 1000],
  soda: ['مياه غازية', 'مل', 0.0015, 4000],
  fruit: ['فواكه مشكلة مجمدة', 'غم', 0.0065, 2000],
  ice_cream: ['آيس كريم فانيلا', 'غم', 0.009, 1500],
};

// made: recipe + options · retail: bought ready (cost), own stock
// opts: size | milk | sugar | extra | origin
export const ITEMS = [
  { key: 'espresso', cat: 'espresso', name: 'إسبريسو', price: 2.25, prep: 2, pop: 6, words: ['اسبريسو', 'إسبريسو'], recipe: [['esp_beans', 18], ['cup_s', 1]], opts: ['extra'], core: true },
  { key: 'americano', cat: 'espresso', name: 'أمريكانو', price: 2.75, prep: 2, pop: 9, words: ['امريكانو', 'أمريكانو'], recipe: [['esp_beans', 18], ['cup_l', 1], ['lid', 1]], opts: ['size', 'sugar', 'extra'], core: true },
  { key: 'cappuccino', cat: 'espresso', name: 'كابتشينو', price: 3.25, prep: 4, pop: 13, words: ['كابتشينو', 'كابوتشينو', 'كابتشينو'], recipe: [['esp_beans', 18], ['milk', 150], ['cup_l', 1], ['lid', 1]], opts: ['size', 'milk', 'sugar', 'extra'], core: true },
  { key: 'latte', cat: 'espresso', name: 'لاتيه', price: 3.5, prep: 4, pop: 14, words: ['لاتيه', 'لاتي'], recipe: [['esp_beans', 18], ['milk', 200], ['cup_l', 1], ['lid', 1]], opts: ['size', 'milk', 'sugar', 'extra'], core: true },
  { key: 'flat_white', cat: 'espresso', name: 'فلات وايت', price: 3.5, prep: 4, pop: 7, words: ['فلات وايت', 'فلات'], recipe: [['esp_beans', 36], ['milk', 120], ['cup_s', 1], ['lid', 1]], opts: ['milk', 'sugar'] },
  { key: 'cortado', cat: 'espresso', name: 'كورتادو', price: 3, prep: 3, pop: 4, words: ['كورتادو'], recipe: [['esp_beans', 18], ['milk', 60], ['cup_s', 1]], opts: ['milk'] },
  { key: 'spanish', cat: 'espresso', name: 'سبانش لاتيه', price: 3.75, prep: 4, pop: 9, words: ['سبانش', 'اسبانش', 'spanish'], recipe: [['esp_beans', 18], ['milk', 170], ['condensed', 30], ['cup_l', 1], ['lid', 1]], opts: ['size', 'milk', 'extra'] },
  { key: 'mocha', cat: 'espresso', name: 'موكا', price: 3.75, prep: 5, pop: 5, words: ['موكا'], recipe: [['esp_beans', 18], ['milk', 170], ['choc', 25], ['cup_l', 1], ['lid', 1]], opts: ['size', 'milk', 'extra'] },
  { key: 'macchiato', cat: 'espresso', name: 'ماكياتو', price: 2.5, prep: 2, pop: 3, words: ['ماكياتو', 'ميكاتو'], recipe: [['esp_beans', 18], ['milk', 30], ['cup_s', 1]], opts: ['extra'] },

  { key: 'v60', cat: 'specialty', name: 'V60', price: 4.5, prep: 6, pop: 6, words: ['v60', 'في 60', 'في ستين'], recipe: [['filter_beans', 18], ['filter_paper', 1], ['cup_l', 1]], opts: ['origin'] },
  { key: 'chemex', cat: 'specialty', name: 'كيمكس (لشخصين)', price: 7, prep: 8, pop: 3, words: ['كيمكس', 'chemex', 'كيميكس'], recipe: [['filter_beans', 32], ['filter_paper', 1], ['cup_l', 2]], opts: ['origin'] },
  { key: 'aeropress', cat: 'specialty', name: 'إيروبرس', price: 4.25, prep: 5, pop: 3, words: ['ايروبرس', 'إيروبرس', 'aeropress'], recipe: [['filter_beans', 17], ['filter_paper', 1], ['cup_l', 1]], opts: ['origin'] },
  { key: 'cold_brew', cat: 'cold', name: 'كولد برو', price: 4, prep: 2, pop: 7, words: ['كولد برو', 'cold brew', 'كولدبرو'], recipe: [['filter_beans', 22], ['ice', 120], ['cup_cold', 1], ['lid', 1]], opts: ['origin'] },

  { key: 'iced_latte', cat: 'cold', name: 'آيس لاتيه', price: 3.75, prep: 3, pop: 12, words: ['ايس لاتيه', 'آيس لاتيه', 'لاتيه مثلج', 'لاتيه بارد'], recipe: [['esp_beans', 18], ['milk', 180], ['ice', 150], ['cup_cold', 1], ['lid', 1]], opts: ['size', 'milk', 'sugar', 'extra'], core: true },
  { key: 'iced_spanish', cat: 'cold', name: 'آيس سبانش لاتيه', price: 4, prep: 3, pop: 8, words: ['ايس سبانش', 'سبانش مثلج', 'سبانش بارد'], recipe: [['esp_beans', 18], ['milk', 160], ['condensed', 30], ['ice', 150], ['cup_cold', 1], ['lid', 1]], opts: ['size', 'milk'] },
  { key: 'iced_americano', cat: 'cold', name: 'آيس أمريكانو', price: 3, prep: 2, pop: 5, words: ['ايس امريكانو', 'امريكانو مثلج', 'امريكانو بارد'], recipe: [['esp_beans', 18], ['ice', 180], ['cup_cold', 1], ['lid', 1]], opts: ['size', 'sugar'] },
  { key: 'frappe', cat: 'cold', name: 'فرابيه كراميل', price: 4.25, prep: 5, pop: 5, words: ['فرابيه', 'فرابي', 'فرابتشينو'], recipe: [['esp_beans', 18], ['milk', 150], ['caramel', 25], ['ice', 200], ['ice_cream', 60], ['cup_cold', 1], ['lid', 1]], opts: ['size'] },
  { key: 'mojito', cat: 'cold', name: 'موهيتو', price: 3.5, prep: 4, pop: 6, words: ['موهيتو', 'موخيتو', 'mojito'], recipe: [['mint', 8], ['lime', 40], ['sugar', 20], ['soda', 250], ['ice', 150], ['cup_cold', 1], ['lid', 1]], opts: [] },
  { key: 'smoothie', cat: 'cold', name: 'سموذي فواكه', price: 3.75, prep: 4, pop: 5, words: ['سموذي', 'سموثي', 'smoothie'], recipe: [['fruit', 180], ['ice', 100], ['cup_cold', 1], ['lid', 1]], opts: [] },
  { key: 'lemon_mint', cat: 'cold', name: 'ليمون ونعنع', price: 3, prep: 3, pop: 6, words: ['ليمون ونعنع', 'ليمون بالنعنع', 'ليموناضه'], recipe: [['mint', 6], ['lime', 60], ['sugar', 25], ['ice', 200], ['cup_cold', 1], ['lid', 1]], opts: [] },
  { key: 'iced_matcha', cat: 'cold', name: 'آيس ماتشا لاتيه', price: 4.25, prep: 3, pop: 4, words: ['ماتشا مثلج', 'ايس ماتشا'], recipe: [['matcha', 3], ['milk', 200], ['ice', 150], ['cup_cold', 1], ['lid', 1]], opts: ['milk'] },

  { key: 'tea', cat: 'tea', name: 'شاي', price: 1.5, prep: 1, pop: 6, words: ['شاي'], recipe: [['tea_bag', 1], ['cup_s', 1]], opts: ['sugar'], core: true },
  { key: 'karak', cat: 'tea', name: 'شاي كرك', price: 2.5, prep: 4, pop: 5, words: ['كرك'], recipe: [['karak_mix', 10], ['milk', 150], ['condensed', 15], ['cup_s', 1], ['lid', 1]], opts: [] },
  { key: 'hot_choc', cat: 'tea', name: 'هوت شوكليت', price: 3.25, prep: 3, pop: 4, words: ['هوت شوكليت', 'شوكولاته ساخنه', 'هوت تشوكلت'], recipe: [['cocoa', 25], ['milk', 220], ['cup_l', 1], ['lid', 1]], opts: ['size', 'milk'] },
  { key: 'matcha_latte', cat: 'tea', name: 'ماتشا لاتيه', price: 4, prep: 3, pop: 4, words: ['ماتشا', 'matcha'], recipe: [['matcha', 3], ['milk', 220], ['cup_l', 1], ['lid', 1]], opts: ['milk', 'sugar'] },
  { key: 'arabic', cat: 'tea', name: 'قهوة عربية', price: 1.5, prep: 1, pop: 4, words: ['قهوه عربيه', 'عربيه'], recipe: [['arabic', 8], ['cup_s', 1]], opts: [] },
  { key: 'turkish', cat: 'tea', name: 'قهوة تركية', price: 2, prep: 3, pop: 5, words: ['تركيه', 'قهوه تركيه'], recipe: [['turkish', 10], ['cup_s', 1]], opts: ['sugar'] },

  { key: 'cheesecake', cat: 'sweets', name: 'تشيز كيك', price: 3.5, cost: 1.25, pop: 6, words: ['تشيز كيك', 'تشيزكيك', 'cheesecake'], retail: true, reorder: 8 },
  { key: 'san_seb', cat: 'sweets', name: 'سان سباستيان', price: 4, cost: 1.45, pop: 4, words: ['سان سباستيان', 'سان سيباستيان'], retail: true, reorder: 6 },
  { key: 'brownie', cat: 'sweets', name: 'براونيز', price: 2.25, cost: 0.65, pop: 6, words: ['براونيز', 'براوني'], retail: true, reorder: 12 },
  { key: 'cookie', cat: 'sweets', name: 'كوكيز', price: 1.75, cost: 0.4, pop: 7, words: ['كوكيز', 'كوكي'], retail: true, reorder: 15 },
  { key: 'muffin', cat: 'sweets', name: 'مافن شوكولاتة', price: 2, cost: 0.55, pop: 4, words: ['مافن', 'مفن'], retail: true, reorder: 10 },
  { key: 'croissant', cat: 'breakfast', name: 'كرواسون زبدة', price: 1.75, cost: 0.45, pop: 8, words: ['كرواسون', 'كروسان', 'كراوسون', 'كرواسان', 'كروسون'], retail: true, reorder: 20 },
  { key: 'zaatar_croissant', cat: 'breakfast', name: 'كرواسون زعتر وجبنة', price: 2.5, cost: 0.75, pop: 5, words: ['كرواسون زعتر', 'زعتر'], retail: true, reorder: 12 },
  { key: 'halloumi', cat: 'breakfast', name: 'ساندويش حلوم وبيستو', price: 3.5, cost: 1.1, pop: 5, words: ['حلوم'], retail: true, reorder: 10 },
  { key: 'turkey', cat: 'breakfast', name: 'كرواسون تيركي وجبنة', price: 3.75, cost: 1.2, pop: 5, words: ['تيركي', 'ديك رومي'], retail: true, reorder: 10 },
  { key: 'egg_sandwich', cat: 'breakfast', name: 'ساندويش بيض وأفوكادو', price: 3.75, cost: 1.25, pop: 4, words: ['بيض', 'افوكادو'], retail: true, reorder: 8 },
  { key: 'granola', cat: 'breakfast', name: 'جرانولا ولبنة يونانية', price: 3.25, cost: 1, pop: 3, words: ['جرانولا', 'غرانولا'], retail: true, reorder: 8 },
  { key: 'beans_250', cat: 'beans', name: 'حبوب قهوة مختصة 250 غم', price: 9, cost: 4.2, pop: 1.2, words: [], retail: true, reorder: 10 },
  { key: 'beans_1kg', cat: 'beans', name: 'حبوب قهوة خلطة البيت 1 كغ', price: 28, cost: 14, pop: 0.5, words: ['كيلو', 'بالكيلو'], retail: true, reorder: 4 },
  { key: 'water', cat: 'ready', name: 'مياه معدنية', price: 0.75, cost: 0.15, pop: 5, words: [], retail: true, reorder: 48, core: true },
  { key: 'sparkling', cat: 'ready', name: 'مياه فوارة', price: 1.5, cost: 0.55, pop: 2, words: ['فواره', 'سان بيليجرينو'], retail: true, reorder: 24 },
];

export const ORIGINS = { اثيوبي: ['إثيوبيا — يرغاتشيفي', 0.5], كولومبي: ['كولومبيا — هويلا', 0], برازيلي: ['البرازيل — سانتوس', 0], كيني: ['كينيا AA', 0.75], يمني: ['اليمن — حراز', 1.5], غواتيمالي: ['غواتيمالا', 0.25], رواندي: ['رواندا', 0.5] };

/** option groups (milk: the alternative replaces cow milk in the recipe) */
export function optionGroups(f, { alt = [], origins = [] }) {
  const P = (x) => (x ? Math.max(0.25, Math.round(x * f * 4) / 4) : 0);
  return {
    size: { group: 'الحجم', required: true, options: [{ name: 'صغير', delta: 0 }, { name: 'وسط', delta: P(0.5), mult: 1.3 }, { name: 'كبير', delta: P(1), mult: 1.6 }] },
    milk: alt.length ? { group: 'الحليب', required: true, options: [{ name: 'حليب كامل', delta: 0 }, ...alt.map((k) => ({ name: k === 'oat' ? 'حليب شوفان' : 'حليب لوز', delta: P(0.75), add: [{ ing: k, qty: 180 }, { ing: 'milk', qty: -180 }] }))] } : null,
    sugar: { group: 'السكر', required: true, options: [{ name: 'بدون سكر', delta: 0 }, { name: 'سكر خفيف', delta: 0, add: [{ ing: 'sugar', qty: 6 }] }, { name: 'سكر وسط', delta: 0, add: [{ ing: 'sugar', qty: 10 }] }] },
    extra: { group: 'إضافات', multi: true, options: [{ name: 'شوت إضافي', delta: P(0.75), add: [{ ing: 'esp_beans', qty: 18 }] }, { name: 'سيروب فانيلا', delta: P(0.5), add: [{ ing: 'vanilla', qty: 15 }] }, { name: 'سيروب كراميل', delta: P(0.5), add: [{ ing: 'caramel', qty: 15 }] }, { name: 'سيروب بندق', delta: P(0.5), add: [{ ing: 'hazelnut', qty: 15 }] }] },
    origin: origins.length > 1 ? { group: 'الحبوب', required: true, options: origins.map(([n, d]) => ({ name: n, delta: P(d) })) } : null,
  };
}
