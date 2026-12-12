// System-builder agent: does it understand what the owner wrote? (pure planner, no server needed) — node test/builder.test.mjs
import { plan } from '../server/lib/builder.js';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ✗', m); } };
const names = (p) => (p.blueprint.catalog || []).flatMap((c) => c.items.map((i) => i.name));
const item = (p, n) => (p.blueprint.catalog || []).flatMap((c) => c.items).find((i) => i.name === n);

const cafe = plan('بدي كافيه اسمه "روستري الراشد" بعبدون، فيه 40 كرسي داخلي وتراس، 3 باريستا و2 كاشير. بنقدم اسبريسو ولاتيه وكابتشينو وفلات وايت، قهوة مختصة V60 وكيمكس بحبوب إثيوبي وكولومبي، مشروبات باردة (آيس لاتيه، كولد برو، سموذي، موهيتو)، شاي ومشروبات ساخنة، حلويات (تشيز كيك، براونيز، كرواسان) وسندويشات فطور. بدنا الحليب بأنواعه (شوفان، لوز) كإضافة مدفوعة، وأحجام صغير ووسط وكبير. فيه توصيل على طلبات، وبدنا بطاقة ولاء، وبنبيع حبوب قهوة مطحونة بالكيلو.');
const B = cafe.blueprint;
ok(B.engine === 'restaurant' && B.kind === 'cafe' && B.name === 'روستري الراشد', 'seated café → restaurant engine (floor, bookings, waiters), kind café');
ok(cafe.study.needs.length >= 15 && cafe.study.coverage >= 80 && /محرك المطاعم/.test(cafe.study.architecture.reason), 'studied the requirements + architecture before planning');
ok(B.areas.map((a) => a.name).join() === 'الصالة الداخلية,التراس' && B.areas.reduce((a, x) => a + x.seats, 0) === 40, 'seating: indoor + terrace = 40 seats');
ok(B.staff.waiters >= 2 && B.channels.talabat?.commission === 22, 'waiters + Talabat with its commission');
ok(item(cafe, 'ساندويش حلوم وبيستو')?.recipe && item(cafe, 'ساندويش حلوم وبيستو').prep === 5, 'breakfast prepared in the kitchen (prep time + stock)');
ok(B.size === 'medium' && B.seats === 40, `"صغير ووسط وكبير" are cup sizes, not the café size (got ${B.size})`);
ok(B.staff.cashiers === 2 && B.staff.baristas === 3, 'staff: 2 cashiers, 3 baristas');
for (const n of ['V60', 'كيمكس (لشخصين)', 'كولد برو', 'موهيتو', 'سموذي فواكه', 'فلات وايت', 'تشيز كيك', 'براونيز', 'كرواسون زبدة']) ok(names(cafe).includes(n), `menu has ${n}`);
ok(!names(cafe).some((n) => /نسكافيه|شيبس|طاقة|كولا/.test(n)), 'no car-wash cafeteria items');
ok(item(cafe, 'لاتيه').price === 3.5 && item(cafe, 'V60').price === 4.5, 'Abdoun price level');
ok(B.option_groups.milk.options.map((o) => o.name).join() === 'حليب كامل,حليب شوفان,حليب لوز' && item(cafe, 'لاتيه').opts.includes('milk'), 'oat & almond milk on milk drinks');
ok(B.option_groups.origin.options.length === 2 && item(cafe, 'V60').opts.includes('origin'), 'bean origins on filter coffee');
ok(B.order_types.join() === 'takeaway,dine_in' && B.tables === 14, 'takeaway + dine-in, 14 tables, no car order type');
ok(cafe.notYet.some((x) => x.includes('ولاء')) && cafe.notYet.some((x) => x.includes('بالوزن')) && !cafe.notYet.some((x) => x.includes('طلبات')) && new Set(cafe.notYet.map((x) => x.slice(0, 8))).size === cafe.notYet.length, 'gaps: loyalty + sale by weight, once each (delivery apps are covered)');
ok(item(cafe, 'لاتيه').recipe.some(([k]) => k === 'milk') && B.ingredients.oat && B.ingredients.filter_beans, 'recipes + only the ingredients the menu needs');

const wash = plan('كافتيريا صغيرة جنب المغسلة بأسعار بسيطة');
ok(wash.blueprint.engine === 'cafe' && wash.study.coverage === 100 && wash.blueprint.order_types.includes('car') && item(wash, 'لاتيه').price < 2.5, 'car-wash cafeteria: car orders + budget prices');

const ph = plan('صيدلية اسمها "صيدلية الراشد"');
ok(ph.blueprint.name === 'صيدلية الراشد' && plan('محل اسمها نور').blueprint.name === 'نور', '"اسمها" reads the whole name (not just "ا")');
ok(ph.blueprint.template === 'pharmacy' && ph.blueprint.track_expiry && !ph.notYet.some((x) => x.includes('انتهاء')) && ph.study.needs.find((n) => n.need.includes('انتهاء')).ok && ph.notYet.some((x) => x.includes('تأمين')), 'pharmacy: expiry/batches covered; insurance still said plainly as missing');
ok(plan('محل عطور بنتابع تواريخ الانتهاء').blueprint.track_expiry && !plan('محل موبايلات').blueprint.track_expiry, 'expiry turned on only when needed');
const cases = [['محل موبايلات صغير اسمه "الراشد موبايل" بيع إكسسوارات وصيانة', 'mobiles'], ['عندي محل اكسسوارات سيارات وبنركّبها', 'car_accessories'], ['بدي مطعم شاورما', 'restaurant'], ['سوبرماركت فيه 4 كاشير', 'supermarket'], ['محل ملابس اطفال', 'clothing'], ['محل عطور', 'generic_shop']];
for (const [t, tpl] of cases) ok(plan(t).blueprint.template === tpl, `"${t}" → ${tpl} (got ${plan(t).blueprint.template})`);
ok(plan('بدي مطعم مشاوي').notYet.some((x) => x.includes('منيو المطعم')), 'restaurant: says its menu is still a fixed template');
ok(plan('محل اكسسوارات سيارات وبنركب').blueprint.catalog.some((c) => c.items.some((i) => i.type === 'service')), 'installation services when mentioned');

// companies → the ERP engine
const co = plan('شركة توزيع مواد غذائية اسمها "شركة النخبة للتوزيع" عنا 18 موظف و4 مندوبين ومستودعين، بنبيع آجل للسوبرماركتات وبدنا محاسبة ورواتب');
ok(co.blueprint.engine === 'erp' && co.blueprint.industry === 'food_distribution' && co.blueprint.name === 'شركة النخبة للتوزيع', 'a distribution company → ERP engine, food industry, its name');
ok(co.blueprint.staff.employees === 18 && co.blueprint.staff.sales === 4 && co.blueprint.warehouses.length === 2, 'company staff: 18 employees, 4 reps, 2 warehouses');
ok(co.study.coverage >= 85 && co.notYet.some((x) => x.includes('جوفوترة')), 'ERP study: high coverage, e-invoicing honestly listed as missing');
const bm = plan('بدي نظام ERP لشركة مواد بناء، اسمنت وحديد للمقاولين، وبنستورد بالدولار');
ok(bm.blueprint.engine === 'erp' && bm.blueprint.industry === 'building_materials' && bm.notYet.some((x) => x.includes('العملات')), 'building materials + imports → multi-currency is a stated gap');
ok(plan('صيدلية اسمها صيدلية الشفاء عنا 3 موظفين ومستودع وبنبيع آجل').blueprint.engine === 'retail', 'a pharmacy with staff and a store room is still a shop, not a company');
ok(plan('صيدلية اسمها صيدلية الشفاء عنا 3 موظفين').blueprint.name === 'صيدلية الشفاء', 'unquoted name stops where the description goes on');
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
