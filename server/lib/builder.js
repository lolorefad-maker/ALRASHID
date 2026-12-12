// System-builder agent ("مهندس الأنظمة"): the owner describes a business in his own words → the agent writes a blueprint
// (which engine, catalogue, staff, AI agents, and — honestly — what is not supported yet) → on approval it builds a real,
// separate system: its own data folder, port and process, seeded, registered in the group hub with its own key and revenue
// account, linked back (daily sales + agents' highlights) and reachable from the unified login screen.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileP = promisify(execFile);
import { all, one, run, insert, ROOT } from '../core/db.js';
import { randomToken } from '../core/auth.js';
import { CATS, INGREDIENTS, ITEMS, ORIGINS, optionGroups } from './cafe-library.js';
import { study } from './study.js';

const ENGINES_DIR = process.env.ENGINES_DIR || path.resolve(ROOT, '..');
const SYSTEMS_DIR = process.env.SYSTEMS_DIR || path.resolve(ROOT, '..', 'alrashed-systems');
const FIRST_PORT = Number(process.env.BUILT_FIRST_PORT || 4500);

export const ENGINES = {
  restaurant: { label: 'نظام مطعم', dir: 'alrashed-restaurant', kind: 'restaurant', seed: 'server/seed.js',
    features: ['مخطط الصالة والطاولات وحالتها لحظياً', 'شاشات مطبخ لكل محطة + شاشة التمرير', 'إرسال الطلب على مراحل (مقبلات/رئيسي/حلو)', 'تقسيم الحساب والإكراميات وخدمة 10%', 'توصيل بالهاتف والتطبيقات مع العمولة', 'الحجوزات وعدم الحضور', 'وصفات ومخزون وهدر', 'ورديات وصندوق', 'تقارير وتصدير Excel'],
    agents: ['نزار — المدير العام', 'الشيف سامر — المطبخ والجودة', 'لينا — الصالة والتوقعات', 'مراد — المشتريات وقائمة التحضير', 'جود — هندسة المنيو', 'رنا — الرقابة المالية', 'يوسف — التوصيل والعملاء'] },
  cafe: { label: 'نظام كافيه', dir: 'alrashed-cafe', kind: 'cafe', seed: 'server/seed-cafe-blueprint.js',
    features: ['كاشير بالباركود والخيارات (حجم/سكر/إضافات)', 'شاشة الباريستا', 'وصفات تخصم المكونات', 'ورديات وصندوق', 'تقارير وتصدير Excel'],
    agents: ['سلمى — المديرة', 'طارق — العمليات والتوقعات', 'مراد — المخزون', 'جود — هندسة المنيو', 'رنا — الرقابة المالية'] },
  retail: { label: 'نظام محل / متجر', dir: 'alrashed-cafe', kind: 'shop', seed: 'server/seed-blueprint.js',
    features: ['كاشير بالباركود (قارئ أو كاميرا الجوال)', 'أصناف بالتكلفة وحد الطلب', 'خدمات (تركيب/صيانة) بدون مخزون', 'استلام بضاعة وجرد وهدر', 'ورديات وصندوق بعدّ أعمى', 'تقارير ربح لكل صنف وتصدير Excel'],
    agents: ['سلمى — مديرة المحل', 'طارق — التوقعات والذروة', 'مراد — المخزون وطلب الشراء', 'جود — تسعير ومزيج الأصناف', 'رنا — الرقابة المالية'] },
  erp: { label: 'نظام ERP للشركات', dir: 'alrashed-erp', kind: 'erp', seed: 'server/seed-blueprint.js',
    features: ['محاسبة بالقيد المزدوج: كل مستند يرحّل قيده فوراً، ميزان مراجعة وميزانية وقائمة دخل', 'مبيعات آجلة ونقدية، سقف ائتمان، مرتجعات، سندات قبض وأعمار ذمم', 'أوامر شراء باعتماد، استلام، فواتير موردين، منع التكرار، سندات صرف', 'مخزون بعدة مستودعات بتكلفة متوسطة، تحويل وجرد', 'رواتب أردنية: ضمان اجتماعي وضريبة دخل وملف تحويل بنكي', 'ضريبة المبيعات 16% وإقرار كل شهرين', 'إقفال الفترات وسجل تدقيق وفصل صلاحيات (8 أدوار)', 'توقع النقد 45 يوماً'],
    agents: ['خالد — المدير المالي (السيولة والقرارات)', 'ليلى — التحصيل والائتمان', 'سامي — المشتريات والمخزون', 'نور — التدقيق الداخلي', 'رامي — الموارد البشرية والرواتب', 'هالة — الضرائب والامتثال'] },
};
// companies: the ERP engine's industries (the starter kit of items / customers / suppliers / jobs lives in alrashed-erp/server/library.js)
const ERP_INDUSTRIES = {
  food_distribution: { label: 'توزيع مواد غذائية', words: ['مواد غذائيه', 'غذائيه', 'تموينيه', 'اغذيه', 'بقالات', 'سوبرماركتات', 'رز', 'سكر', 'زيوت'] },
  building_materials: { label: 'مواد بناء', words: ['مواد بناء', 'اسمنت', 'حديد', 'بلوك', 'مقاولين', 'مقاولات', 'انشاءات', 'ادوات صحيه', 'بلاط'] },
  electronics: { label: 'أجهزة كهربائية', words: ['اجهزه كهربائيه', 'كهربائيات', 'ثلاجات', 'غسالات', 'مكيفات', 'شاشات', 'اجهزه منزليه'] },
  general_trading: { label: 'تجارة عامة', words: [] },
};
const ERP_WORDS = ['شركه', 'شركتي', 'erp', 'اي ار بي', 'محاسبه', 'محاسب', 'قيود', 'ميزانيه', 'رواتب', 'موظف', 'موظفين', 'مستودع', 'مستودعات', 'موردين', 'جمله', 'توزيع', 'موزع', 'مندوب', 'مندوبين', 'ذمم', 'اجل', 'فواتير', 'ضريبه', 'مؤسسه', 'مصنع'];

const C = (category, icon, color, items) => ({ category, icon, color, items });
const I = (name, price, cost, pop = 1, extra = {}) => ({ name, price, cost, pop, ...extra });
const SV = (name, price, minutes = 30, pop = 1) => ({ name, price, type: 'service', minutes, pop });
export const TEMPLATES = {
  car_accessories: { engine: 'retail', label: 'إكسسوارات سيارات', words: ['سيارات', 'سياره', 'سيارة', 'سيارتك', 'زينة سيارات', 'تظليل', 'فرش سيارات', 'حساسات', 'داش كام', 'شاشات سيارات'], // 'accessories' alone is not enough: phones have accessories too
    catalog: [
      C('إلكترونيات السيارة', 'bolt', '#2563EB', [I('شاشة أندرويد 9 إنش', 120, 72, 1.2), I('كاميرا خلفية', 25, 11, 2), I('حساسات اصطفاف (4)', 30, 13, 1.5), I('شاحن سيارة سريع', 6, 2.2, 5), I('حامل جوال مغناطيسي', 4, 1.4, 6), I('كاميرا داش كام', 45, 24, 1)]),
      C('فرش وتلبيس', 'sparkle', '#7C3AED', [I('فرش جلد كامل', 85, 46, 0.6), I('دعاسات مطاط (طقم)', 18, 7, 3), I('تلبيس ستيرنج جلد', 12, 4.5, 3), I('غطاء سيارة', 22, 10, 1)]),
      C('إضاءة', 'bolt', '#D97706', [I('لمبات LED أمامية (زوج)', 15, 6, 3), I('لمبات زينون (طقم)', 35, 17, 1.2), I('إضاءة داخلية RGB', 9, 3.5, 2)]),
      C('عناية وتنظيف', 'droplet', '#059669', [I('معطر سيارة', 2.5, 0.9, 9), I('شمع تلميع', 8, 3.4, 3), I('مكنسة سيارة', 20, 9, 1.3), I('منظف تابلوه', 3.5, 1.3, 5)]),
      C('خدمات التركيب', 'wrench', '#DC2626', [SV('تركيب شاشة', 10, 45, 1.5), SV('تركيب حساسات', 15, 60, 1), SV('تركيب كاميرا', 7, 30, 1.2), SV('تظليل زجاج', 40, 90, 0.8)]),
    ] },
  mobiles: { engine: 'retail', label: 'محل موبايلات', words: ['موبايل', 'موبايلات', 'جوال', 'جوالات', 'هواتف', 'خلوي', 'ايفون', 'سامسونج', 'شاشات جوال', 'كفرات'],
    catalog: [
      C('أجهزة', 'phone', '#2563EB', [I('سامسونج A15', 115, 98, 1), I('شاومي ريدمي 13', 95, 80, 1.2), I('آيفون 13 مستعمل', 330, 290, 0.4)]),
      C('إكسسوارات', 'bolt', '#7C3AED', [I('كفر سيليكون', 3, 0.8, 8), I('حماية شاشة زجاج', 2.5, 0.5, 9), I('شاحن 25 واط', 8, 3.5, 4), I('سماعات بلوتوث', 18, 9, 2), I('كيبل تايب سي', 3, 0.9, 6), I('باور بانك 10000', 15, 7.5, 2)]),
      C('صيانة', 'wrench', '#DC2626', [SV('تغيير شاشة (أجرة)', 10, 40, 1.5), SV('تغيير بطارية (أجرة)', 5, 20, 1.2), SV('تعريف وبرمجة', 5, 30, 1)]),
    ] },
  supermarket: { engine: 'retail', label: 'سوبرماركت / ميني ماركت', words: ['سوبرماركت', 'سوبر ماركت', 'ماركت', 'بقالة', 'دكانة', 'مواد غذائية', 'تموين'],
    catalog: [
      C('مواد غذائية', 'box', '#059669', [I('أرز 4 كغ', 4.5, 3.6, 4), I('سكر 2 كغ', 1.6, 1.25, 5), I('زيت دوار الشمس 1.5 لتر', 2.4, 1.85, 4), I('معكرونة 500 غ', 0.55, 0.38, 7), I('حمص معلب', 0.6, 0.38, 6)]),
      C('ألبان وأجبان', 'droplet', '#2563EB', [I('حليب 1 لتر', 0.95, 0.75, 10), I('لبنة 500 غ', 1.6, 1.2, 6), I('جبنة بيضاء 500 غ', 2.2, 1.6, 4), I('لبن 1 كغ', 1.1, 0.82, 7)]),
      C('مشروبات وسناكات', 'coffee', '#D97706', [I('مياه 1.5 لتر', 0.35, 0.2, 14), I('مشروب غازي 330 مل', 0.45, 0.28, 12), I('شيبس', 0.35, 0.22, 11), I('شوكولاتة', 0.5, 0.32, 9)]),
      C('منظفات', 'sparkle', '#7C3AED', [I('مسحوق غسيل 3 كغ', 4.75, 3.7, 2), I('سائل جلي', 1.2, 0.8, 4), I('محارم 10 علب', 2.9, 2.2, 3)]),
    ] },
  clothing: { engine: 'retail', label: 'محل ملابس', words: ['ملابس', 'ألبسة', 'البسة', 'أزياء', 'بوتيك', 'أحذية', 'احذيه'],
    catalog: [
      C('رجالي', 'tag', '#2563EB', [I('قميص رجالي', 18, 8, 3), I('بنطلون جينز', 22, 10, 3), I('تيشيرت قطن', 9, 3.5, 5), I('جاكيت شتوي', 45, 22, 1)]),
      C('نسائي', 'tag', '#DB2777', [I('بلوزة نسائية', 16, 7, 3), I('فستان', 35, 15, 1.5), I('عباية', 40, 18, 1)]),
      C('أطفال', 'tag', '#059669', [I('طقم أطفال', 14, 6, 3), I('بيجاما أطفال', 9, 4, 3)]),
      C('أحذية وإكسسوارات', 'tag', '#D97706', [I('حذاء رياضي', 30, 15, 2), I('حزام جلد', 8, 3, 2), I('جرابات (3 أزواج)', 3, 1, 5)]),
    ] },
  pharmacy: { engine: 'retail', label: 'صيدلية', words: ['صيدليه', 'صيدلية', 'ادويه', 'دواء', 'صيدلاني', 'روشته'],
    catalog: [
      C('أدوية بدون وصفة', 'box', '#059669', [I('بنادول 500 ملغ 24 حبة', 1.65, 1.2, 9), I('بروفين 400 ملغ', 2.1, 1.5, 5), I('أدفيل 200 ملغ', 3.2, 2.3, 3), I('شراب سعال أطفال', 3.5, 2.4, 3), I('أوتريفين بخاخ أنف', 2.9, 2.05, 3), I('مضاد حموضة جافيسكون', 4.75, 3.4, 2)]),
      C('فيتامينات ومكملات', 'sparkle', '#D97706', [I('فيتامين C 1000', 6.5, 4, 3), I('فيتامين D3 50000', 5.25, 3.2, 3), I('أوميغا 3', 12, 7.5, 1.5), I('زنك', 4.5, 2.7, 2)]),
      C('عناية شخصية وتجميل', 'droplet', '#DB2777', [I('واقي شمس SPF50', 14, 8.5, 1.5), I('كريم مرطب سيرافي', 11.5, 7.6, 2), I('غسول وجه', 8.75, 5.4, 2), I('معجون أسنان سنسوداين', 3.9, 2.6, 4)]),
      C('أطفال وأمهات', 'tag', '#2563EB', [I('حفاضات مقاس 4', 9.5, 7.2, 3), I('حليب أطفال 400 غم', 11, 8.6, 2), I('مناديل مبللة', 1.75, 1.05, 5)]),
      C('مستلزمات طبية', 'shield', '#DC2626', [{ ...I('جهاز قياس ضغط', 28, 17, 0.4), dated: false }, I('شرائط سكري 50', 16, 11, 1), I('كمامات 50', 2.5, 1.1, 3), I('شاش ولاصق جروح', 1.5, 0.7, 4)]),
      C('خدمات', 'wrench', '#7C3AED', [SV('قياس ضغط وسكر', 1, 5, 2), SV('حقنة (أجرة)', 1.5, 10, 1)]),
    ] },
  generic_shop: { engine: 'retail', label: 'محل تجاري', words: [],
    catalog: [
      C('منتجات سريعة البيع', 'box', '#2563EB', [I('منتج أ', 5, 2.8, 5), I('منتج ب', 9, 5, 3), I('منتج ج', 15, 8.5, 2)]),
      C('منتجات مميزة', 'star', '#7C3AED', [I('منتج مميز 1', 35, 20, 1), I('منتج مميز 2', 60, 36, 0.6)]),
      C('خدمات', 'wrench', '#DC2626', [SV('خدمة 1', 10, 30, 1)]),
    ] },
  restaurant: { engine: 'restaurant', label: 'مطعم', words: ['مطعم', 'مطاعم', 'مشاوي', 'شاورما', 'بيتزا', 'برجر', 'مندي', 'منسف', 'طاولات', 'مطبخ', 'وجبات', 'حمص وفلافل', 'فلافل'] },
  cafe: { engine: 'cafe', label: 'كافيه', words: ['كافيه', 'كافي', 'كوفي', 'قهوة', 'قهوه', 'كافتيريا', 'كافيتيريا', 'مقهى', 'باريستا'] },
};

// things owners often ask for that the engines do not do yet — the agent says so instead of pretending
const NOT_YET = [
  [['تقسيط', 'اقساط', 'أقساط', 'دين', 'ديون', 'ذمم', 'آجل', 'اجل'], 'البيع بالآجل والأقساط وكشف حساب العميل'],
  [['جملة', 'جمله', 'تجار'], 'أسعار الجملة وحسابات التجار'],
  [['اونلاين', 'أونلاين', 'متجر الكتروني', 'متجر إلكتروني', 'موقع', 'انستغرام', 'انستجرام'], 'المتجر الإلكتروني والطلب أونلاين'],
  [['مواعيد', 'موعد', 'حجز مواعيد'], 'حجز المواعيد'],
  [['نقاط', 'ولاء', 'بطاقة عضوية'], 'برنامج نقاط الولاء'],
  [['رواتب', 'دوام', 'حضور'], 'الرواتب والدوام (موجودة في نظام الراشد الرئيسي)'],
];

const norm = (s) => String(s || '').replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').toLowerCase();
const AR_DIGITS = (s) => String(s).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
// an unquoted name ends where the owner goes on describing ("اسمها صيدلية الشفاء عنا 3 موظفين…" → "صيدلية الشفاء")
const cleanName = (s) => String(s).split(/\s(?:عنا|عندنا|عندي|عندها|فيها|فيه|بدي|بدنا|وبدنا|وبن\S*|بن\S*|و?\d+|جنب|في|على|مع)(?:\s|$)/)[0].replace(/\s+/g, ' ').trim();
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 10);

/** description (Arabic, any dialect) → blueprint + the reasoning behind every choice */
export function plan(text) {
  const t = norm(AR_DIGITS(text)), why = [];
  const has = (w) => t.includes(norm(w));
  const erpHits = ERP_WORDS.filter(has);
  const companyWord = /شركه|مؤسسه|مصنع|شركتنا|شركتي/.test(t), shopish = /محل|صيدليه|مطعم|كافيه|كافي|مقهي|كوفي|بقاله|دكانه/.test(t);
  if (has('erp') || has('اي ار بي') || (companyWord && erpHits.length >= (shopish ? 4 : 2)) || (!shopish && erpHits.length >= 4)) return planCompany(text, t, has, erpHits);
  // 1) which business: score every template by the words found
  const scores = Object.entries(TEMPLATES).map(([k, tp]) => [k, [...new Map(tp.words.filter(has).map((w) => [norm(w), w])).values()]]).sort((a, b) => b[1].length - a[1].length);
  let [tpl, hits] = scores[0];
  if (!hits.length) { tpl = 'generic_shop'; why.push('لم أجد نوع نشاط معروف في الوصف ← بدأت بقالب "محل تجاري" عام، عدّل الأصناف قبل البناء.'); }
  else why.push(`وجدت ${hits.map((w) => `"${w}"`).join('، ')} ← نوع النشاط: ${TEMPLATES[tpl].label}.`);
  const T = TEMPLATES[tpl];
  const seats0 = Number((t.match(/(\d+)\s*(?:كرسي|مقعد|مقاعد|كراسي)/) || [])[1]) || null;
  const seated = !!seats0 || /طاولات|جلسه|تراس|داخلي|كراسي|قعده|حجز/.test(t);
  const kind = tpl === 'cafe' ? (seated ? 'cafe_seated' : 'cafe_kiosk') : tpl;
  // STUDY FIRST: requirements of this kind of business → which engine covers most of them → architecture
  const S = study(text, kind);
  const engine = S.engine, E = ENGINES[engine];
  why.push(`درست احتياجات "${{ cafe_seated: 'كافيه بجلسات', cafe_kiosk: 'كافيه سفري / كاونتر' }[kind] || T.label}": ${S.needs.length} احتياج لنظام احترافي ← المحرك يغطي ${S.coverage}% منها.`);
  why.push(`المعمارية: ${S.architecture.reason}`);
  // 2) name
  const m = String(text).match(/(?:اسمها|اسمه|باسم|اسم المحل|اسم المطعم|اسم الكافيه|اسم الصيدليه|اسم الصيدلية|اسم الشركه|اسم الشركة)(?![\u0621-\u064A])\s*[:：]?\s*["«]?([^"»\n,،.]{2,40})/);
  const name = cleanName(m ? m[1] : `${T.label.split(" / ")[0]} الراشد`);
  why.push(m ? `اسم المشروع من الوصف: "${name}".` : `لم يُذكر اسم ← اقترحت "${name}" (عدّله).`);
  // 3) size & staff
  const nCash = Number((t.match(/(\d+)\s*(?:كاشير|كاشيره|موظف|موظفين|عمال|بياع)/) || [])[1]) || null;
  const seats = Number((t.match(/(\d+)\s*(?:كرسي|مقعد|مقاعد|كراسي)/) || [])[1]) || null;
  const BIZ = '(?:محل|كافيه|كافي|مطعم|مكان|سوبرماركت|سوبر ماركت|ماركت|المحل|الكافيه|المطعم|المكان)';
  const size = seats ? (seats >= 60 ? 'large' : seats <= 20 ? 'small' : 'medium')
    : new RegExp(`${BIZ}\\s+(?:كبير|ضخم)|مول|زحمه|فروع`).test(t) ? 'large' : new RegExp(`${BIZ}\\s+(?:صغير|بسيط)|دكانه`).test(t) ? 'small' : 'medium';
  const nBar = Number((t.match(/(\d+)\s*(?:باريستا|باريستات)/) || [])[1]) || null;
  why.push(`الحجم: ${{ small: 'صغير', medium: 'متوسط', large: 'كبير' }[size]}${seats ? ` (${seats} مقعد)` : ''}${nCash ? `، ${nCash} على الكاشير` : ''}${nBar ? `، ${nBar} باريستا` : ''}.`);
  // 4) services (installation / repair) for shops
  const wantsService = /تركيب|ركب|صيان|تصليح|خدمه|خدمات|تظليل/.test(t) || (tpl === 'pharmacy' && /قياس|نقيس|ضغط|سكري|حقن/.test(t));
  let catalog = T.catalog ? JSON.parse(JSON.stringify(T.catalog)) : null;
  if (catalog && engine === 'retail') {
    const svc = catalog.filter((c) => c.items.some((i) => i.type === 'service'));
    if (!wantsService && svc.length && tpl !== 'generic_shop') { catalog = catalog.filter((c) => !svc.includes(c)); why.push('لم تُذكر خدمات تركيب أو صيانة ← بدون قسم خدمات (أضفه إن احتجت).'); }
    else if (svc.length) why.push(tpl === 'car_accessories' ? 'ذُكرت خدمات تركيب ← أضفت قسم خدمات تُربط برقم لوحة السيارة فتظهر في سجل السيارة عند الراشد.' : 'ذُكرت خدمات صيانة ← أضفت قسم خدمات (أجرة بدون مخزون).');
  }
  const notYet = NOT_YET.filter(([ws]) => ws.some(has)).map(([, l]) => l);
  let cafe = null;
  if (engine === 'restaurant' && tpl === 'restaurant') notYet.push('بناء منيو المطعم من الوصف — يُبنى حالياً من قالب مطعم جاهز (مشاوي ومنسف) وتعدّله من شاشة المنيو بعد البناء');
  if (tpl === 'cafe') {
    cafe = planCafe(t, has, { seats, size, engine }); why.push(...cafe.why); notYet.push(...cafe.notYet); catalog = cafe.catalog;
  }
  for (const g of S.gaps) if (!notYet.some((x) => x.startsWith(g.split(' ')[0]))) notYet.push(g);
  if (notYet.length) why.push(`طلبات غير مدعومة بعد في هذا المحرك: ${notYet.join('، ')} — سأبني الباقي وأوضحها لك.`);
  const branches = Number((t.match(/(\d+)\s*(?:فروع|فرع)/) || [])[1]) || 1;
  if (branches > 1) why.push(`${branches} فروع ← كل فرع يُبنى كنظام مستقل مربوط بفرعه في الراشد (ابنِ الأول ثم كرّر).`);
  return {
    blueprint: { name, engine, template: tpl, track_expiry: engine === 'retail' && (['pharmacy', 'supermarket'].includes(tpl) || /انتهاء|صلاحيه|تواريخ|اكسباير/.test(t)), kind: tpl === 'cafe' ? 'cafe' : E.kind, size, seats, staff: { cashiers: nCash || (size === 'large' ? 3 : 2), managers: 1, technicians: wantsService ? 1 : 0, waiters: cafe?.extra?.waiters, baristas: nBar || (size === 'large' ? 3 : size === 'small' ? 1 : 2) },
      demo_days: 45, catalog, branch_id: 1, ...(cafe ? cafe.extra : {}) },
    reasoning: why, features: E.features, agents: E.agents, notYet: [...new Set(notYet)], study: S,
  };
}

/** a company (trading / distribution / wholesale): the ERP engine — accounting, sales on credit, purchasing, stock, payroll */
function planCompany(text, t, has, erpHits) {
  const why = [`وجدت ${erpHits.slice(0, 6).map((w) => `"${w}"`).join('، ') || '"ERP"'} ← هذه شركة تحتاج نظام ERP (محاسبة، ذمم، مشتريات، مخزون، رواتب) وليس كاشير محل.`];
  const scores = Object.entries(ERP_INDUSTRIES).map(([k, x]) => [k, x.words.filter(has)]).sort((a, b) => b[1].length - a[1].length);
  const [industry, ih] = scores[0][1].length ? scores[0] : ['general_trading', []];
  why.push(ih.length ? `النشاط: ${ERP_INDUSTRIES[industry].label} (من ${ih.map((w) => `"${w}"`).join('، ')}) ← أصناف وعملاء وموردين ووظائف هذا القطاع كبداية.` : 'لم يتضح القطاع ← بدأت بقالب "تجارة عامة"؛ عدّل الأصناف بعد البناء.');
  const S = study(text, 'company');
  why.push(`درست احتياجات شركة: ${S.needs.length} احتياج ← محرك ERP يغطي ${S.coverage}% منها.`);
  why.push(`المعمارية: ${S.architecture.reason}`);
  const m = String(text).match(/(?:اسمها|اسمه|باسم|اسم الشركة|اسم الشركه|اسم المؤسسة|اسم المؤسسه)(?![ء-ي])\s*[:：]?\s*["«]?([^"»\n,،.]{2,40})/);
  const name = cleanName(m ? m[1] : { food_distribution: 'شركة الراشد للتوزيع', building_materials: 'شركة الراشد لمواد البناء', electronics: 'شركة الراشد للأجهزة الكهربائية' }[industry] || 'شركة الراشد التجارية');
  why.push(m ? `اسم الشركة من الوصف: "${name}".` : `لم يُذكر اسم ← اقترحت "${name}" (عدّله).`);
  const nEmp = Number((t.match(/(\d+)\s*(?:موظف|موظفين|عامل|عمال|شخص)/) || [])[1]) || null;
  const nSales = Number((t.match(/(\d+)\s*(?:مندوب|مندوبين|مندوبي مبيعات)/) || [])[1]) || null;
  const nWh = Number((t.match(/(\d+)\s*(?:مستودع|مستودعات|مخزن|مخازن)/) || [])[1]) || (/مستودعين|مخزنين/.test(t) ? 2 : null);
  const size = nEmp ? (nEmp >= 40 ? 'large' : nEmp <= 8 ? 'small' : 'medium') : /شركه\s+(?:كبيره|ضخمه)|فروع/.test(t) ? 'large' : /شركه\s+(?:صغيره|ناشئه)/.test(t) ? 'small' : 'medium';
  const employees = Math.max(4, Math.min(120, nEmp || { small: 6, medium: 13, large: 30 }[size]));
  const sales = Math.max(1, Math.min(12, nSales || { small: 1, medium: 3, large: 5 }[size]));
  const whCount = Math.max(1, Math.min(4, nWh || (size === 'large' ? 2 : 1)));
  const warehouses = ['المستودع الرئيسي', 'مستودع الزرقاء', 'مستودع إربد', 'مستودع العقبة'].slice(0, whCount);
  why.push(`الحجم: ${{ small: 'صغيرة', medium: 'متوسطة', large: 'كبيرة' }[size]} — ${employees} موظف على الرواتب، ${sales} مندوب مبيعات، ${whCount} مستودع.`);
  why.push('المستخدمون بفصل صلاحيات: مالك، مدير مالي، محاسب، مندوبين، مشتريات، أمين مستودع، موارد بشرية، مدقق — كل واحد يرى ما يخصه فقط.');
  why.push('بيانات تجريبية 6 أشهر كاملة بالقيود، فيها مشاكل حقيقية مزروعة (عميل متأخر فوق سقفه، فاتورة مورّد مكررة، مندوب بخصومات عالية، ضغط سيولة قادم) ليشتغل الوكلاء من أول يوم.');
  const notYet = [...S.gaps];
  if (notYet.length) why.push(`غير موجود بعد في محرك ERP: ${notYet.join('، ')} — سأبني الباقي وأوضحها لك.`);
  return {
    blueprint: { name, engine: 'erp', template: `erp_${industry}`, industry, kind: 'erp', size, staff: { sales, employees, cashiers: sales }, warehouses, demo_days: 180, branch_id: 1, catalog: null },
    reasoning: why, features: ENGINES.erp.features, agents: ENGINES.erp.agents, notYet: [...new Set(notYet)], study: S,
  };
}

/** café: the menu is assembled from the library according to what the owner wrote */
function planCafe(t, has, { seats, size, engine }) {
  const why = [], notYet = [];
  const anyW = (ws) => ws.some(has);
  // price level from the area / concept
  const premium = anyW(['عبدون', 'دابوق', 'الصويفيه', 'الشميساني', 'الدوار السابع', 'الدوار الخامس', 'مول', 'مختصه', 'specialty', 'روستري', 'فاخر', 'راقي']);
  const budget = anyW(['مغسله', 'جامعه', 'طلاب', 'شعبي', 'محطه', 'كشك', 'رخيص', 'اسعار بسيطه']);
  const f = premium ? 1 : budget ? 0.6 : 0.82;
  why.push(premium ? 'المنطقة/المفهوم راقٍ (مختص) ← أسعار مستوى عبدون: لاتيه 3.5 د.أ، V60 4.5 د.أ.' : budget ? 'مكان شعبي/خدمي ← أسعار اقتصادية (لاتيه ≈ 2.25 د.أ).' : 'لا مؤشر على المنطقة ← أسعار متوسطة لعمّان (لاتيه ≈ 3 د.أ) — عدّلها إن لزم.');
  const R = (x) => Math.max(0.25, Math.round(x * f * 4) / 4);
  // items the owner named, categories he named generally, plus the essentials
  const named = ITEMS.filter((i) => i.words.some(has));
  const catsNamed = Object.entries(CATS).filter(([, c]) => anyW(c.words)).map(([k]) => k);
  const pick = new Map();
  for (const i of named) pick.set(i.key, i);
  for (const c of catsNamed) if (ITEMS.filter((i) => i.cat === c && pick.has(i.key)).length < 2) ITEMS.filter((i) => i.cat === c).sort((a, b) => b.pop - a.pop).slice(0, 3).forEach((i) => pick.set(i.key, i));
  for (const i of ITEMS.filter((x) => x.core)) pick.set(i.key, i);
  if (catsNamed.includes('beans') || named.some((i) => i.cat === 'specialty')) ['beans_250', 'beans_1kg'].forEach((k) => pick.set(k, ITEMS.find((i) => i.key === k)));
  why.push(`المنيو من وصفك: ${named.length} صنف ذكرته بالاسم${catsNamed.length ? ` + أقسام ذكرتها عموماً (${catsNamed.map((c) => CATS[c].name).join('، ')})` : ''} + الأساسيات (إسبريسو، أمريكانو، كابتشينو، لاتيه، آيس لاتيه، شاي، مياه) ← ${pick.size} صنف، كل مشروب بوصفة تخصم المكونات.`);
  // milk alternatives & bean origins
  const alt = [has('شوفان') || has('oat') ? 'oat' : null, has('لوز') || has('almond') ? 'almond' : null].filter(Boolean);
  if (alt.length) why.push(`حليب بديل (${alt.map((a) => (a === 'oat' ? 'شوفان' : 'لوز')).join('، ')}) كخيار مدفوع (+${R(0.75)} د.أ) يحلّ محل الحليب في الوصفة فيخصم من مخزونه هو.`);
  const origins = Object.entries(ORIGINS).filter(([w]) => has(w)).map(([, o]) => o);
  if (origins.length) why.push(`أصل الحبوب: ${origins.map((o) => o[0]).join('، ')} ← خيار "الحبوب" على مشروبات الفلتر.`);
  const groups = optionGroups(f, { alt, origins });
  if (anyW(['احجام', 'حجم', 'صغير ووسط'])) why.push('الأحجام صغير/وسط/كبير على المشروبات — الكميات في الوصفة تكبر مع الحجم.');
  // order types: dine-in when there is seating; "for a car" only near a car wash / drive-thru
  const dine = !!seats || anyW(['طاولات', 'جلسه', 'تراس', 'داخلي', 'كراسي', 'قعده']);
  const car = anyW(['مغسله', 'درايف', 'سياره', 'سيارات']);
  const order_types = ['takeaway', ...(dine ? ['dine_in'] : []), ...(car ? ['car'] : [])];
  why.push(`أنواع الطلب: سفري${dine ? `، داخل الكافيه${seats ? ` (${Math.ceil(seats / 3)} طاولة)` : ''}` : ''}${car ? '، للسيارة' : ''}.`);
  if (anyW(['طلبات', 'كريم', 'توصيل', 'ديليفري', 'دليفري'])) notYet.push('تطبيقات التوصيل (طلبات/كريم) بعمولتها — في محرك الكافيه تُسجَّل كبيع سفري؛ متوفرة كاملة في محرك المطعم');
  if (anyW(['بالكيلو', 'بالوزن', 'ميزان'])) why.push('البيع بالوزن على ميزان غير موجود بعد ← جهّزت بدله عبوات حبوب 250 غم و1 كغ بباركود.');
  // catalog for the editor + recipes/options the seeder needs
  const catalog = Object.entries(CATS).map(([ck, c]) => ({ category: c.name, icon: c.icon, color: c.color,
    items: [...pick.values()].filter((i) => i.cat === ck).map((i) => ({ key: i.key, name: i.name, price: R(i.price), pop: i.pop, prep: i.prep, ...(i.retail ? { cost: i.cost, reorder: i.reorder } : { recipe: i.recipe, opts: i.opts.filter((o) => groups[o]) }) })) }))
    .filter((c) => c.items.length);
  const used = new Set(catalog.flatMap((c) => c.items.flatMap((i) => (i.recipe || []).map((r) => r[0]))));
  for (const g of Object.values(groups)) for (const o of g?.options || []) for (const a of o.add || []) used.add(a.ing);
  const ingredients = Object.fromEntries([...used].map((k) => [k, INGREDIENTS[k]]));
  const volume = Math.round(Math.max(60, Math.min(260, seats ? seats * 2.6 : { small: 70, medium: 115, large: 190 }[size])));
  const HOURS = premium ? [[7, 5], [8, 10], [9, 10], [10, 8], [11, 6], [12, 6], [13, 6], [14, 5], [15, 6], [16, 8], [17, 9], [18, 10], [19, 11], [20, 11], [21, 10], [22, 7], [23, 4]]
    : [[7, 6], [8, 12], [9, 12], [10, 9], [11, 6], [12, 6], [13, 7], [14, 7], [15, 9], [16, 10], [17, 10], [18, 8], [19, 6], [20, 5], [21, 3]];
  const extra = {};
  if (engine === 'restaurant') {
    const COURSE = { espresso: 'drink', specialty: 'drink', cold: 'drink', tea: 'drink', ready: 'drink', beans: 'drink', sweets: 'dessert', breakfast: 'main' };
    catalog.forEach((c) => { const ck = Object.keys(CATS).find((k) => CATS[k].name === c.category); c.course = COURSE[ck] || 'drink'; });
    // breakfast is prepared in the kitchen: a "prepared portion" ingredient gives it a prep time and keeps its stock
    for (const c of catalog.filter((x) => x.course === 'main')) for (const i of c.items) if (!i.recipe) { const k = `kit_${i.key}`; ingredients[k] = [`${i.name} (مجهّز)`, 'قطعة', i.cost, 6]; i.recipe = [[k, 1]]; i.opts = []; i.prep = 5; delete i.cost; }
    const areas = [];
    const terrace = has('تراس') || has('حديقه') || has('روف'), vip = has('vip') || has('جلسات خاصه');
    const total = seats || 40;
    const tSeats = terrace ? Math.round(total * 0.35) : 0, vSeats = vip ? Math.min(12, Math.round(total * 0.15)) : 0;
    areas.push({ name: 'الصالة الداخلية', seats: total - tSeats - vSeats });
    if (terrace) areas.push({ name: has('روف') ? 'الروف' : has('حديقه') ? 'الحديقة' : 'التراس', seats: tSeats, prefix: 'TR' });
    if (vip) areas.push({ name: 'جلسات VIP', seats: vSeats, prefix: 'V' });
    extra.areas = areas;
    why.push(`الجلوس: ${areas.map((a) => `${a.name} ${a.seats} مقعد`).join('، ')} ← طاولات 2 و4 أشخاص على مخطط الصالة، مع حجوزات وعدم حضور.`);
    const ch = {};
    if (has('طلبات')) ch.talabat = { name: 'طلبات', commission: 22 };
    if (has('كريم')) ch.careem = { name: 'كريم فود', commission: 18 };
    extra.channels = ch;
    if (Object.keys(ch).length) why.push(`التوصيل: ${Object.values(ch).map((c) => `${c.name} (عمولة ${c.commission}%)`).join('، ')} ← يُحسب صافي كل قناة بعد العمولة.`);
    const nW = Number((t.match(/(\d+)\s*(?:ويتر|جرسون|نادل|ويترز)/) || [])[1]) || null;
    extra.waiters = nW || Math.max(1, Math.ceil(total / 18));
    why.push(`الفريق في الصالة: ${extra.waiters} ويتر + كابتن صالة + استقبال للحجوزات، والباريستا على شاشة البار.`);
    const i = notYet.findIndex((x) => x.startsWith('تطبيقات التوصيل')); if (i >= 0) notYet.splice(i, 1); // the restaurant engine has them
  }
  return { why, notYet, catalog, extra: { ...extra, option_groups: groups, ingredients, order_types, tables: seats ? Math.ceil(seats / 3) : dine ? 10 : 0, volume, hours: HOURS, price_factor: f } };
}

const portFree = (port) => new Promise((res) => { const s = net.createServer().once('error', () => res(false)).once('listening', () => s.close(() => res(true))).listen(port, '127.0.0.1'); });
async function nextPort() {
  const used = new Set(all('SELECT port FROM built_systems').map((r) => r.port));
  for (let p = FIRST_PORT; p < FIRST_PORT + 200; p++) if (!used.has(p) && (await portFree(p))) return p;
  throw new Error('no free port');
}
const health = async (port) => { try { return await (await fetch(`http://127.0.0.1:${port}/api/v1/health`, { signal: AbortSignal.timeout(1500) })).json(); } catch { return null; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function startInstance(row) {
  const E = ENGINES[row.engine];
  const out = fs.openSync(path.join(row.dir, 'server.log'), 'a');
  const child = spawn(process.execPath, [path.join(ENGINES_DIR, E.dir, 'server/index.js')], { env: { ...process.env, PORT: String(row.port), DATA_DIR: path.join(row.dir, 'data'), DB_PATH: '' }, stdio: ['ignore', out, out], windowsHide: true });
  child.unref();
  fs.closeSync(out); // the child has its own handle; keeping ours open would lock the folder on Windows
  run(`UPDATE built_systems SET pid = ?, status = 'running' WHERE id = ?`, [child.pid, row.id]);
  return child.pid;
}
export function stopInstance(row) {
  if (row.pid) { try { process.kill(row.pid); } catch { /* already gone */ } }
  run(`UPDATE built_systems SET pid = NULL, status = 'stopped' WHERE id = ?`, [row.id]);
}
/** remove a built system: stop it, revoke its key, take its pushed sales and their unsynced journal entries out of the group
 *  books, unregister it. Its own data folder is KEPT (renamed) — nothing of the owner's is deleted from disk. */
export async function removeInstance(row) {
  const linked = row.linked_id ? one('SELECT * FROM linked_systems WHERE id = ?', [row.linked_id]) : null;
  const code = linked?.code || row.code;
  const synced = one(`SELECT COUNT(*) n FROM journal_entries WHERE ref_type = 'external' AND sync_status = 'synced' AND ref_id IN (SELECT id FROM external_sales WHERE system = ?)`, [code]).n;
  if (synced) throw new Error(`${synced} قيد من مبيعات هذا النظام أُرسل للمحاسبة الخارجية — لا يمكن حذفه تلقائياً؛ أوقفه بدلاً من ذلك`);
  stopInstance(row);
  const sales = one('SELECT COUNT(*) n, COALESCE(SUM(gross),0) g FROM external_sales WHERE system = ?', [code]);
  run(`DELETE FROM journal_entries WHERE ref_type = 'external' AND ref_id IN (SELECT id FROM external_sales WHERE system = ?)`, [code]);
  run('DELETE FROM external_sales WHERE system = ?', [code]);
  if (linked) { if (linked.api_key_id) run('UPDATE api_keys SET revoked = 1 WHERE id = ?', [linked.api_key_id]); run('DELETE FROM linked_systems WHERE id = ?', [linked.id]); }
  run('DELETE FROM built_systems WHERE id = ?', [row.id]);
  // the stopped process needs a moment to release its database files (Windows locks them)
  const target = `${row.dir}.removed-${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36).slice(-4)}`;
  let kept = row.dir;
  for (let i = 0; i < 20 && kept === row.dir; i++) { await sleep(250); try { fs.renameSync(row.dir, target); kept = target; } catch { /* still locked */ } }
  return { days: sales.n, gross: sales.g, kept };
}

/** on hub start: bring back every built system that was running */
export async function resumeInstances() {
  for (const row of all(`SELECT * FROM built_systems WHERE status = 'running'`)) if (!(await health(row.port)) && fs.existsSync(row.dir)) startInstance(row);
}
export async function listInstances() {
  return Promise.all(all('SELECT b.*, l.name linked_name, l.active linked_active FROM built_systems b LEFT JOIN linked_systems l ON l.id = b.linked_id ORDER BY b.id DESC')
    .map(async (r) => ({ ...r, blueprint: undefined, template_label: TEMPLATES[r.template]?.label, engine_label: ENGINES[r.engine]?.label, health: await health(r.port), url: `http://localhost:${r.port}` })));
}

/** build → seed → register in the hub → start → link back → push history. Returns the steps it took. */
export async function build(bpIn, { ctx, createLinked, hubUrl }) {
  const steps = [], step = (t) => steps.push({ at: new Date().toISOString().slice(11, 19), t });
  const bp = { ...bpIn };
  const E = ENGINES[bp.engine];
  if (!E) throw new Error('محرك غير معروف');
  if (!String(bp.name || '').trim()) throw new Error('اكتب اسم المشروع');
  if (bp.engine !== 'erp' && (bp.engine !== 'restaurant' || bp.catalog) && !(bp.catalog || []).some((c) => c.items?.length)) throw new Error('أضف صنفاً واحداً على الأقل');
  const SHORT = { pharmacy: 'pharm', car_accessories: 'acc', mobiles: 'mob', supermarket: 'mkt', clothing: 'wear', generic_shop: 'shop', restaurant: 'rest', cafe: 'cafe2' };
  const base = slug(bp.code) || SHORT[bp.template] || (bp.engine === 'erp' ? 'erp' : 'sys');
  let code = base, i = 2;
  while (one('SELECT id FROM built_systems WHERE code = ?', [code]) || one('SELECT id FROM linked_systems WHERE code = ?', [code]) || fs.existsSync(path.join(SYSTEMS_DIR, code))) code = `${base}${i++}`;
  bp.code = code; bp.user_prefix = code;
  const port = await nextPort();
  const dir = path.join(SYSTEMS_DIR, code);
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'blueprint.json'), JSON.stringify(bp, null, 2));
  step(`مجلد النظام ${dir} والمنفذ ${port}`);

  // 1) seed its own database
  const password = bp.demo_password ? 'Rashed@2026' : randomToken(9);
  const env = { ...process.env, DATA_DIR: path.join(dir, 'data'), SEED_PASSWORD: password, USER_PREFIX: code, BUSINESS_NAME: bp.name };
  const fromBlueprint = bp.engine !== 'restaurant' || bp.catalog?.length;
  if (bp.engine === 'erp' && !bp.staff?.employees) bp.staff = { ...(bp.staff || {}), employees: 12, sales: bp.staff?.cashiers || 3 };
  const args = fromBlueprint ? [path.join(ENGINES_DIR, E.dir, bp.engine === 'restaurant' ? 'server/seed-blueprint.js' : E.seed), path.join(dir, 'blueprint.json')] : [path.join(ENGINES_DIR, E.dir, E.seed), '--demo'];
  const { stdout: outTxt } = await execFileP(process.execPath, args, { env, cwd: path.join(ENGINES_DIR, E.dir), encoding: 'utf8', timeout: 240000, maxBuffer: 8e6, windowsHide: true }); // async: the hub keeps serving while it seeds
  const seeded = JSON.parse(outTxt.trim().split('\n').filter((l) => l.startsWith('{')).pop());
  step(`قاعدة بيانات خاصة: ${seeded.users.length} مستخدمين، ${seeded.orders} عملية بيع تجريبية`);

  // 2) register in the hub (own key + own revenue account), then start it
  const url = `http://localhost:${port}`;
  const linked = createLinked({ name: bp.name, kind: E.kind, code, url, branch_id: bp.branch_id || ctx.branch }, ctx);
  step(`سُجّل في المجموعة: حساب إيرادات ${linked.account} ومفتاح ربط خاص`);
  const id = insert('built_systems', { code, name: bp.name, engine: bp.engine, template: bp.template, port, dir, status: 'stopped', blueprint: JSON.stringify(bp), linked_id: linked.id,
    owner_username: seeded.users.find((u) => u.role === 'owner')?.username, created_by: ctx.user.id });
  startInstance(one('SELECT * FROM built_systems WHERE id = ?', [id]));
  let h = null;
  for (let k = 0; k < 40 && !h; k++) { await sleep(250); h = await health(port); }
  if (!h) throw new Error('النظام لم يبدأ — راجع ' + path.join(dir, 'server.log'));
  step(`يعمل على ${url}`);

  // 3) link it back to the hub and push its history so the group report and agents see it immediately
  const owner = seeded.users.find((u) => u.role === 'owner');
  const login = await (await fetch(url + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: owner.username, password }) })).json();
  const call = (p, body, method = 'POST') => fetch(url + '/api' + p, { method, headers: { Authorization: 'Bearer ' + login.token, 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).then((r) => r.json());
  await call('/settings/alrashed', { enabled: true, url: hubUrl, api_key: linked.key, branch_id: String(linked.branch_id) }, 'PUT');
  const days = Math.min(90, bp.engine !== 'restaurant' || bp.catalog?.length ? bp.demo_days ?? 45 : 61);
  let synced = 0;
  for (let d = days - 1; d >= 0; d--) { const x = new Date(); x.setDate(x.getDate() - d); const ds = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; const r = await call('/link/sync', { date: ds }); if (r.ok) synced++; }
  step(`ربط تلقائي مع الراشد وإرسال ${synced} يوم مبيعات مع ملاحظات وكلائه`);
  return { id, code, name: bp.name, url, port, users: seeded.users, password, linked_id: linked.id, account: linked.account, synced, steps };
}
