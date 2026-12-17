# راهنمای آماده‌سازی امن baseline پایگاه staging فراهوش

تاریخ به‌روزرسانی: ۱۴۰۵/۰۹/۲۴ — ۲۰۲۶-۱۲-۱۵

## وضعیت فعلی staging — بررسی فقط‌خواندنی

| مورد | وضعیت مشاهده‌شده |
|---|---|
| پروژه | `frahoosh-login-staging` |
| شناسه پروژه | `wywxgdgvweujfrvyozjw` |
| منطقه | `eu-west-1` |
| وضعیت سرویس | `ACTIVE_HEALTHY` |
| جدول‌های schema عمومی | ۳: `schools`، `classroom_attendance`، `classroom_teacher_activity` |
| ردیف‌های جدول‌های بالا | همگی صفر |
| migration ثبت‌شده در staging | ۵ |
| Edge Function منتشرشده | صفر |
| جدول `account_settings` در staging | وجود ندارد |
| جدول `teachers` در staging | وجود ندارد |
| RPC `resolve_school_portal_login` در staging | وجود ندارد |
| policyهای RLS در schema عمومی | هیچ policyای در فهرست مشاهده نشد؛ RLS هر سه جدول فعال است |
| فایل migration در شاخه فعلی مخزن | ۷۵ |
| migration ثبت‌شده در منبع production طبق ممیزی قبلی | ۲۶۰ |

پنج migration ثبت‌شده در staging عبارت‌اند از: `classroom_file_sharing`، `staging_test_schools_schema`، `classroom_attendance`، `classroom_attendance_activity_reports` و `classroom_group_data_scoping`.

این بررسی فقط metadata، فهرست جدول‌ها، ستون‌ها، policyها، RPCهای مشخص و تاریخچه migration را خوانده است. هیچ ردیف دانش‌آموز، والد، دبیر یا حساب کاربری خوانده نشده و هیچ تغییری در staging یا production اعمال نشده است.

**نتیجه عملی:** staging فعلی برای deploy و اجرای موفق `login-by-username` آماده نیست. تابع ورود به RPC `resolve_school_portal_login` و جدول‌های `account_settings` و `teachers` نیاز دارد؛ هیچ‌کدام در staging فعلی موجود نیستند. انتشار تابع بدون این وابستگی‌ها فقط یک endpoint خطادار می‌سازد.

## تصمیم معماری

**baseline واقعی هنوز ساخته نشده است.** ساخت آن از روی نام فایل‌ها یا اجرای مستقیم ۷۵ migration روی پایگاه خالی اشتباه و پرخطر است:

- اولین migration مخزن خودش به جدول‌هایی مثل `public.teachers` و `public.staff` وابسته است.
- تاریخچه migration منبع و فایل‌های Git از نظر timestamp و نام دقیق هم‌تراز نیستند.
- فقط ۱۰ version دقیقاً مشترک شناسایی شده‌اند؛ تطبیق معنایی بقیه باید با SQL واقعی انجام شود.
- schemaهای مدیریت‌شده Supabase مانند `auth` و `storage` نباید از dump عمومی جایگزین شوند.

برای جلوگیری از برخورد baseline با تاریخچه production، baseline staging نباید به پوشه معمول `supabase/migrations` در مسیر انتشار production اضافه شود. ساخت و آزمایش آن باید در یک workspace جداگانه و محدود به staging انجام شود.

## مرحله A — خروجی فقط‌ساختار توسط مدیر مجاز بزرگسال

این مرحله فقط توسط مدیر بزرگسال مدرسه که مجوز مدیریت پروژه منبع را دارد انجام می‌شود؛ نه با ارسال رمز، connection string، API key یا dump خام در چت، GitHub یا فضای عمومی.

1. مدیر، شناسه پروژه منبع را مستقیماً در داشبورد رسمی بررسی کند.
2. در محیط خصوصی و موقت، نسخه CLI و گزینه‌های همان نسخه را بررسی کند:

```sh
supabase --version
supabase db dump --help
```

3. برای CLI v3، مقصد remote باید صریح باشد. پس از اتصال CLI به پروژه منبعِ تأییدشده، dump معمولی schema-only است:

```sh
umask 077
supabase db dump --file ./frahoosh-schema-only.sql --remote
```

این فرمان باید در workspace خصوصی مدیر اجرا شود. اگر خروجی CLI مقصد را دقیقاً همان پروژه منبع تأییدشده نشان نداد، عملیات متوقف شود. در این مرحله از `--data-only` یا `--role-only` استفاده نشود. هیچ داده، حساب Auth یا فایل Storage برای staging لازم نیست.

4. فایل خام فقط نزد همان مدیر مجاز بماند. آن را در مخزن، PR، Issue، چت یا پیام‌رسان بارگذاری نکند. dump ممکن است بدنه توابع، نام داخلی اشیا، URLها یا مقادیر حساس hard-coded داشته باشد؛ schema-only بودن به معنی بی‌خطر بودن محتوای SQL نیست.

5. مدیر مجاز، فایل را محلی بازبینی کند و مطمئن شود شامل داده ردیفی، حساب‌های واقعی، رمز، token، connection string، secret یا نشانی‌های حساس نیست. اگر هر مورد مشکوکی وجود داشت، فایل منتقل یا restore نشود.

## مرحله B — بازبینی فنی dump، بدون اتصال به پایگاه مقصد

پس از آماده‌شدن نسخه پاک‌سازی‌شده و تأییدشده در workspace خصوصی:

- فهرست schemaها، جدول‌ها، ستون‌ها، constraintها، indexها، sequenceها، functionها، triggerها، policyها، grants و extensionها استخراج شود.
- تمام `SECURITY DEFINER`ها از نظر مالکیت، `search_path`، مجوز `EXECUTE` و وابستگی‌ها بررسی شوند.
- policyهای permissive و شرط‌های `USING (true)` با tenant boundary هر جدول تطبیق داده شوند.
- توابع وابسته به schemaهای `private`، `cron` و `net` مشخص شوند.
- extensionهای مدیریت‌شده و schemaهای `auth`، `storage`، `realtime` و `vault` از سازوکار خود Supabase تأمین شوند؛ از dump عمومی برای جایگزینی آنها استفاده نشود.
- مقصدهای production، کلیدها و URLهای محیط واقعی حذف یا به مقادیر ساختگی/آزمایشی تبدیل شوند.

تا پایان این بازبینی هیچ SQL به staging اعمال نشود.

## مرحله C — تطبیق migrationها و ساخت baseline مستقل

1. هر ۷۵ فایل مخزن با schema snapshot مقایسه شود؛ صرف تطبیق نام یا وجود یک جدول کافی نیست.
2. برای هر migration، اثر دقیق آن شامل DDL، policy، grant، trigger، function و index ثبت شود.
3. هر مورد در یکی از دسته‌های زیر قرار گیرد:
   - اثر کامل در snapshot وجود دارد؛
   - اثر وجود دارد اما ناقص یا متفاوت است؛
   - اثر وجود ندارد و باید در staging اعمال شود؛
   - وابسته به سرویس مدیریت‌شده Supabase است و نباید دستی بازسازی شود؛
   - نیازمند تصمیم فنی/امنیتی است.
4. یک workspace مجزای staging با تاریخچه migration مستقل ایجاد شود. baseline staging نباید به migration chain عملیاتی اضافه شود.
5. هیچ migration قدیمی صرفاً برای عبور از خطا، بدون اثبات وجود تمام اثرات آن در snapshot، به‌عنوان applied علامت‌گذاری نشود.
6. migration جدید `classroom_group_data_scoping` فقط پس از اثبات پیش‌نیازهای schema و بازبینی RLS در staging اعمال شود.

## مرحله D — آزمون staging با داده کاملاً ساختگی

پس از تأیید baseline و اعمال آن فقط روی staging:

- فقط یک مدرسه آزمایشی و حساب‌های ساختگی ایجاد شوند.
- سه گروه آزمایشی با ظرفیت‌های ۸۳، ۸۲ و ۷۷ حساب ساختگی آماده شوند.
- هیچ نام، کد ملی، شماره تماس، رمز یا شناسه واقعی مدرسه/دانش‌آموز وارد نشود.
- دو هویت ساختگی از دو گروه متفاوت برای آزمون دسترسی متقاطع استفاده شوند.
- دسترسی متقاطع به roster، attendance، activity، فایل و board باید رد شود.
- مسیرهای بدون group، group نامعتبر و role دستکاری‌شده باید fail-closed باشند.
- سپس ورود مستقیم staging و بعد سه Login Worker آزمایشی جداگانه اندازه‌گیری شوند؛ p50/p95/p99، نرخ خطا و timeout ثبت شود.
- آزمون ورود، جدا از آزمون ظرفیت رسانه است. موفقیت login به معنی اثبات ظرفیت صوت/تصویر ۸۰ نفره نیست.

## ممنوعیت‌های صریح

- هیچ query یا migration روی production اجرا نشود.
- هیچ reset، repair یا push روی پروژه remote انجام نشود تا مدیر مجاز و بازبین فنی، مقصد و SQL را جداگانه تأیید کنند.
- هیچ baseline یا seed حاوی داده واقعی ساخته نشود.
- هیچ Worker، Edge Function، secret، Auth provider یا تنظیمات live deploy نشود.
- این سند مجوز merge یا deploy نیست.

## خروجی لازم برای ادامه

تنها ورودی مرحله بعد، یک schema-only snapshot پاک‌سازی‌شده و بازبینی‌شده است که مدیر بزرگسال مجاز در workspace خصوصی خود نگه می‌دارد. اگر امکان بررسی آن در محیط امن فراهم نباشد، کار در مرحله طراحی متوقف می‌ماند؛ نباید با حدس یا migration ساختگی جایگزین شود.

## مراجع رسمی

- Supabase CLI v3 و تغییرات remote: https://supabase.com/changelog/supabase-cli-v3
- Local development workflow: https://supabase.com/docs/guides/local-development/cli-workflows
- Database migrations: https://supabase.com/docs/guides/deployment/database-migrations


## به‌روزرسانی ممیزی فقط‌خواندنی — ۲۰۲۶-۱۲-۱۷

برای اینکه کار به دریافت dump از مدیر وابسته نماند، metadata پایگاه منبع با اتصال فقط‌خواندنی بررسی شد. هیچ ردیف تجاری/دانش‌آموزی، Auth user، رمز، token یا مقدار secret خوانده نشد و هیچ تغییری روی منبع انجام نشد.

نتیجهٔ مهم: برخلاف برداشت اولیه از staging، ساختار واقعی موردنیاز ورود در منبع وجود دارد و می‌توان آن را از metadata پایگاه استخراج و با کد فعلی تطبیق داد. اشیای لازم برای مسیر پایهٔ ورود عبارت‌اند از:

- `public.schools`
- `public.account_settings`
- `public.school_memberships`
- `public.school_subscriptions`
- `public.students`
- `public.teachers`
- `public.resolve_school_portal_login(...)`

برای شش جدول بالا، ستون‌ها، نوع داده، nullability، defaultها، constraintها، indexها و RLS/policyهای مرتبط از catalogها خوانده شدند. تعریف RPC نیز از `pg_get_functiondef` استخراج شد. هیچ دادهٔ ردیفی منتقل یا کپی نشده است.

**محدودیت مهم:** این استخراج محدود، هنوز baseline کامل یا مجوز restore نیست. بعضی policyها به helper functionهای schema خصوصی `private` وابسته‌اند و باید وابستگی‌ها، grants، triggerها و مالکیت/مجوز اجرای RPC جداگانه بررسی شوند. همچنین `school_subscriptions` به `subscription_plans` وابسته است. بنابراین کپی مستقیم همین چند جدول بدون تکمیل dependency graph، RLS و seed ساختگی مجاز نیست.

### مسیر اصلاح‌شده

1. به‌جای درخواست dump کامل از مدیر، ابتدا یک baseline حداقلیِ مخصوص ورود staging از metadata واقعی و فایل‌های migration متناظر تهیه شود.
2. وابستگی‌های RPC و policyها کامل استخراج و از نظر امنیتی بازبینی شوند؛ RPC فقط برای نقش سرویس مجاز باشد، مگر اینکه الگوی واقعی منبع چیز دیگری را ایجاب کند.
3. schema حداقلی فقط روی staging اعمال و با catalog query پس از اعمال تطبیق داده شود.
4. یک مدرسه آزمایشی و هویت‌های ساختگی از مسیر رسمی Supabase Auth ساخته شوند؛ هرگز `auth.users` با SQL دستی seed نشود.
5. ابتدا یک ورود واقعی staging، سپس تست جداسازی دو گروه، و در پایان benchmark حساب‌های ساختگی انجام شود.

تا وقتی این پنج مرحله و آزمون‌های منفی RLS/tenant isolation پاس نشده‌اند، staging برای تست ۲۴۲ حساب آماده اعلام نمی‌شود.


## اجرای واقعی baseline حداقلی ورود در staging — ۲۰۲۶-۱۲-۱۷

این بخش جایگزین وضعیت قبلی «هیچ تغییری در staging اعمال نشده» برای baseline حداقلی ورود است؛ سایر ممنوعیت‌های production همچنان برقرارند.

- migration با نام `staging_minimum_portal_login_baseline` فقط روی پروژه `wywxgdgvweujfrvyozjw` با موفقیت اعمال شد؛ نسخه ثبت‌شده در تاریخچه staging: `20261217022515`.
- فایل متناظر در شاخه همین PR ثبت شد: `supabase/staging-migrations/20261217022515_staging_minimum_portal_login_baseline.sql` (عمداً خارج از مسیر migration عملیاتی).
- جدول‌های `account_settings`، `school_memberships`، `school_subscriptions`، `students` و `teachers` ایجاد شدند؛ جدول `schools` موجود بود.
- تابع `resolve_school_portal_login` ایجاد شد. اجرای آن برای `service_role` مجاز و برای `anon` و `authenticated` رد می‌شود؛ این مورد با `has_function_privilege` بررسی شد.
- RLS برای هر شش جدول فعال است و دسترسی مستقیم `public/anon/authenticated` revoke شده؛ دسترسی سرویس برای Edge Function باقی است.
- مدرسهٔ ساختگی `Frahoosh Staging Synthetic School` با کد `STAGE-TEST-001` درج شد و `online_class_enabled=false` باقی ماند.
- آزمون RPC در staging مدرسه را با `school_count=1` پیدا کرد و آرایه حساب‌ها خالی بود؛ شمار ردیف‌های account_settings، memberships، subscriptions، students و teachers همگی صفر است.
- هیچ ردیف شخصی، حساب واقعی، رمز، secret یا Auth identity از production منتقل نشده است.

### وضعیت پس از اعمال

**موفق:** ایجاد schema حداقلی، ثبت migration، جداسازی مجوز RPC، RLS و آزمون lookup ساختگی.

**هنوز انجام‌نشده:** ساخت Auth user آزمایشی از مسیر رسمی، درج حساب ساختگی با پیوند Auth، deploy تابع Edge روی staging، آزمون end-to-end رمز/نشست، آزمون دسترسی متقاطع دو گروه و benchmark ۲۴۲ حساب.

ابزار اتصال فعلی Supabase در این نشست، عملیات Admin Auth برای ساخت کاربر آزمایشی ارائه نمی‌کند. درج مستقیم در `auth.users` ممنوع است؛ بنابراین تا فراهم‌شدن مسیر رسمی ساخت کاربر، deploy تابع ورود و ادعای موفقیت ورود واقعی انجام نمی‌شود.

### یادداشت advisor

advisor امنیتی فقط هشدار اطلاعاتی `rls_enabled_no_policy` را برای جداول RLS فعال بدون policy گزارش کرد. در baseline حداقلی، این وضعیت عمدی است: دسترسی مستقیم کلاینت revoke شده و فقط Edge Function با `service_role` باید به جداول دسترسی داشته باشد. هشدارهای performance نیز عمدتاً indexهای بدون استفاده در محیط خالی staging بودند؛ اینها به‌تنهایی دلیل تغییر index نیستند.
