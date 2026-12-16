# zolak-whatsapp

بوت واتساب لـ«زولك»: يربط رقم واتساب كجهاز مرتبط ويرد على الرسايل الخاصة بأسلوب زولك عبر API.

## التشغيل
1. Application > GitHub > repo alsadeghamd9-boop/zolak-whatsapp > Runtime Node.js 20+.
2. Startup: node index.js (بعد npm install).
3. أول تشغيل يطبع في الكونسول كود ربط. على التلفون: واتساب > الأجهزة المرتبطة > ربط جهاز > ربط برقم الهاتف.
4. الجلسة تتحفظ في auth_info.

## config.json
- phone: رقم البوت بدون +
- admin: رقم صاحب البوت (يرسل /pause /resume /status)
- allowlist: الأرقام المسموح لها بالرد
