# نشر نظام الراشد على الإنترنت

النظام جاهز للنشر، لكن النشر الفعلي يحتاج 3 أشياء باسمك: **سيرفر**، و**دومين**، وحساب **جوفوترة** الحقيقي.

## 1. السيرفر

- **المواصفات المقترحة:** سيرفر VPS بنظام Ubuntu 24.04، فيه 2 CPU و4GB RAM.
  - أمثلة: Hetzner (حوالي 5€ بالشهر)، أو DigitalOcean، أو Contabo.
  - هذا يكفي لعدة فروع.
- **لا تفتح المنفذ 4100 للإنترنت مباشرة.** خلّي Caddy قدّامه، لأنه بيعطيك HTTPS تلقائياً.

```bash
# على السيرفر (مرة واحدة)
sudo apt update && sudo apt install -y git caddy
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - && sudo apt install -y nodejs
sudo useradd -r -m -d /opt/alrashed-os alrashed
sudo -u alrashed git clone <رابط المستودع الخاص> /opt/alrashed-os
cd /opt/alrashed-os && sudo -u alrashed npm ci --omit=dev
sudo timedatectl set-timezone Asia/Amman

# التشغيل الدائم
sudo cp deploy/alrashed.service /etc/systemd/system/   # عدّل PUBLIC_URL داخله
sudo systemctl enable --now alrashed

# HTTPS
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile          # ضع الدومين بدل rashed.example.com
sudo systemctl reload caddy
```

- **كلمة مرور المالك:** أول تشغيل بيكتبها في الملف `data/INITIAL_ADMIN_PASSWORD.txt`.
  - ادخل فيها، وغيّرها فوراً، ثم احذف الملف.
  - فعّل **التحقق بخطوتين** من «حسابي».

### بديل Docker

```bash
cd deploy && docker compose up -d
```

## 2. الدومين

- **اشترِ دومين** من Namecheap أو Cloudflare، مثل `alrashed-auto.com`.
- **اعمل سجل A** يؤشّر على IP السيرفر.
- **اكتب الرابط في النظام** في مكانين:
  - في متغيّر البيئة `PUBLIC_URL`
  - في «الإعدادات ← رسائل العملاء ← رابط النظام العام»

  هذا الرابط هو اللي بيطلع في رسائل الفواتير والحجز.

## 3. بعد النشر — قبل أول يوم شغل

1. **النسخ الاحتياطي الخارجي:** من «التصدير والتدقيق ← النسخ الاحتياطي»:
   - **التخزين:** حط بيانات Cloudflare R2 أو Backblaze B2. بيكلّف تقريباً قروش بالشهر.
   - **التشفير:** حط كلمة سر للتشفير، واحفظها برّا النظام.
   - **التجربة:** اضغط «أرسل نسخة الآن وتأكد».
2. **مراقبة السيرفر:** سجّل `https://الدومين/api/health` في UptimeRobot (مجاني)، وبيوصلك إيميل إذا السيرفر وقف.
3. **جوفوترة:** من صفحة «الفوترة الإلكترونية»، قسم «جاهزية التشغيل الفعلي»:
   - كمّل كل البنود.
   - أرسل فاتورة وحدة يدوياً، وتأكد إنها ظهرت في بوابة جوفوترة.
   - بعدها حوّل الإرسال إلى «تلقائي».
4. **الكاميرات:**
   - **البوابة:** كاميرا ANPR بتبعث Webhook على `https://الدومين/api/cameras/ingest`، مع المفتاح اللي بيطلع لما تضيف الكاميرا.
   - **المغسلة:** كاميرا تانية مكانها «المغسلة».
5. **الرسائل:**
   - **للبداية:** وضع «واتساب بضغطة» ما بده أي حساب.
   - **للإرسال التلقائي الكامل:** افتح WhatsApp Business API من Meta Business، وحط Phone number ID والـ Token.

## 4. التحديثات

```bash
cd /opt/alrashed-os && sudo -u alrashed git pull && sudo -u alrashed npm ci --omit=dev && sudo systemctl restart alrashed
```

قاعدة البيانات بتتحدّث لحالها عند التشغيل، فما في داعي تعمل ترحيل يدوي.

## 5. الاستعادة من نسخة احتياطية

```bash
sudo systemctl stop alrashed
BACKUP_KEY='كلمة سر التشفير' node scripts/restore-backup.mjs alrashed-YYYYMMDD-...-auto.db.enc data/alrashed.db
sudo systemctl start alrashed
```

## الأنظمة المرتبطة

- **الكافيه والمطعم والـ ERP:** بينشروا بنفس الطريقة، على نفس السيرفر وبمنافذ مختلفة:
  - الكافيه: 4200
  - المطعم: 4400
  - الـ ERP: 4600
- **الدومين:** كل نظام إله دومين فرعي في Caddy، مثل `cafe.الدومين`.
- **الربط:** بعدها حدّث روابطهم من «المجموعة والأنظمة المرتبطة».
