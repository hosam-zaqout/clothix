# إعداد السحابة (مرة واحدة)

1. أنشئ مشروع Supabase جديد (أو استعمل المتاح — الخطة المجانية مشروعين).
2. SQL Editor → الصق محتوى `schema.sql` → Run.
3. عيّن رمز لوحة المطوّر (غيّر الرمز):
   ```sql
   insert into dev_config(k, v) values ('secret_hash', encode(extensions.digest('رمزك-القوي', 'sha256'), 'hex'))
     on conflict (k) do update set v = excluded.v;
   ```
4. Project Settings → API: انسخ URL و publishable key.
5. Vercel → مشروع جديد من `hosam-zaqout/clothix` → Environment Variables:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_KEY`
6. افتح `https://<الدومين>/#dev` → أدخل رمز المطوّر → «محل جديد» (2nice man + المدير الأول).
7. المدير يدخل من الرابط العادي بجواله وكلمة السر، ويضيف الموظفين من «المستخدمون».

## الأمان
- الجداول مقفلة تماماً؛ الوصول فقط عبر دوال تتحقق من مفتاح المحل السرّي.
- كل محل بياناته منفصلة (store_id)، ومحل موقوف/منتهي ما بيقدر يكتب.
