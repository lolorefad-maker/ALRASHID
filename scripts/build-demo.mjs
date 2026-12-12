// Demo of the system-builder agent: asks Al-Rashed's "مهندس الأنظمة" to build the owner's car-accessories shop from a plain
// Arabic description, exactly as the owner would from the "وكيل بناء الأنظمة" page. Al-Rashed must be running.
// Usage: node scripts/build-demo.mjs [alrashedUrl]
const AR = process.argv[2] || 'http://localhost:4100';
const PW = process.env.DEMO_PASSWORD || 'Rashed@2026';
const { token, error } = await (await fetch(AR + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: PW }) })).json();
if (!token) throw new Error(error);
const api = (p, body) => fetch(AR + '/api' + p, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'X-Branch': '1' }, body: body && JSON.stringify(body) })
  .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; });
if ((await api('/builder')).systems.some((s) => s.template === 'car_accessories')) { console.log('✓ accessories shop already built'); process.exit(0); }
const text = 'عندي محل اكسسوارات سيارات اسمه "الراشد للإكسسوارات" فيه شاشات وحساسات وكاميرات وإضاءة وبنركّبها للزباين، 2 كاشير';
const p = await api('/builder/plan', { text });
p.reasoning.forEach((r) => console.log('  •', r));
const r = await api('/builder/build', { blueprint: { ...p.blueprint, demo_password: true } });
r.steps.forEach((s) => console.log('  ✓', s.t));
console.log(`✓ ${r.name} → ${r.url}  · logins (pw ${PW}): ${r.users.map((u) => u.username).join(', ')}`);
