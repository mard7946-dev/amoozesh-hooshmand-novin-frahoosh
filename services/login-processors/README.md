# سه پردازشگر آزمایشی ورود فراهوش

این پوشه یک نمونهٔ stateless برای سه Cloudflare Worker مستقل در محیط staging است. هر سه Worker از یک کد مشترک استفاده می‌کنند و فقط درخواست ورود را به یک Supabase staging واحد می‌فرستند.

## مرزهای مهم

- هیچ Workerای حساب کاربری، رمز، هش رمز، نشست یا توکن را ذخیره نمی‌کند.
- Worker فقط به مسیر ثابت `/functions/v1/login-by-username` در پروژهٔ staging مجاز است.
- مقصد Worker فقط با تطبیق دقیق `SUPABASE_STAGING_PROJECT_REF` تنظیم‌شده در پیکربندی با hostname مقصد پذیرفته می‌شود؛ پروژهٔ عملیاتی و هر پروژهٔ ناشناخته/دیگر رد می‌شوند.
- Worker فقط publishable/anon key محیط staging را از Secret خودش به Supabase می‌فرستد؛ service-role key هرگز در Worker قرار نمی‌گیرد.
- هر Worker فقط مبدأهای دقیق فهرست‌شده در `ALLOWED_ORIGINS` را می‌پذیرد. مقدار پیش‌فرض فقط localhost آزمایشی است.
- هیچ retry خودکاری وجود ندارد؛ پاسخ‌های redirect نیز مسدود می‌شوند.
- نام کاربری، رمز، توکن، کد ملی و بدنهٔ درخواست log نمی‌شوند.
- درخواست ورود قبل از احراز هویت با hash غیرامنِ school code + username بین سه پردازشگر پخش می‌شود. این hash فقط برای توزیع بار است؛ هیچ نقشی در مجوز یا تعیین کلاس ندارد.
- گروه دانش‌آموز فقط از `profile.classroom_group_id` برگشتی از تابع احراز هویت و دادهٔ معتبر سرور پذیرفته می‌شود.

## نکتهٔ سهمیهٔ رایگان

سه Worker با سه نام در یک حساب Cloudflare، سه پردازشگر مستقل هستند اما سهمیهٔ Free حساب را سه برابر نمی‌کنند. درخواست‌ها، CPU و سهمیهٔ روزانهٔ حساب مشترک‌اند. این نمونه برای سنجش توزیع بار و تأخیر است، نه ادعای سه برابرشدن ظرفیت.

## آماده‌سازی staging توسط مدیر مجاز مدرسه

1. یک Supabase staging مستقل بسازید که هیچ داده یا حساب واقعی مدرسه در آن نباشد.
2. در هر سه فایل `node-1/wrangler.toml`، `node-2/wrangler.toml` و `node-3/wrangler.toml`، مقدار `ALLOWED_ORIGINS` را فقط به origin محیط staging تغییر دهید. origin عملیاتی GitHub Pages را اضافه نکنید.
3. برای هر node، Secretهای staging را جداگانه تنظیم کنید. نمونه برای node-1:

   ```sh
   wrangler secret put SUPABASE_LOGIN_URL --config services/login-processors/node-1/wrangler.toml
   wrangler secret put SUPABASE_ANON_KEY --config services/login-processors/node-1/wrangler.toml
   wrangler deploy --config services/login-processors/node-1/wrangler.toml
   ```

   مقدار `SUPABASE_LOGIN_URL` باید دقیقاً `https://<staging-project-ref>.supabase.co/functions/v1/login-by-username` باشد. مقدار Secretها را در Git، Issue، PR یا چت قرار ندهید. همین مراحل را برای node-2 و node-3 تکرار کنید.
4. پس از بررسی هر سه `/health`، سه نشانی دقیق `https://<worker>.workers.dev/login` را در `portal-login-processors-config.js` قرار دهید. تا آن زمان آرایه خالی می‌ماند و صفحه ورود از مسیر مستقیم فعلی استفاده می‌کند.
5. ابتدا ورود را فقط با حساب‌های ساختگی و محیط staging آزمایش کنید. از اجرای موج ۲۴۲ درخواست تا زمان بررسی محدودیت نرخ Auth و تأیید مدیر مجاز مدرسه خودداری کنید.

## سنجش ۲۴۲ حساب ساختگی

اسکریپت `scripts/benchmark-login-staging.mjs` با `FRAHOOSH_STAGING_LOGIN_MODE=processors`، ۲۴۲ حساب ساختگی را هم‌زمان بین سه URL پخش می‌کند و موارد زیر را می‌سنجد:

- تعداد درخواست و موفقیت هر node؛
- تطبیق header پاسخ با node انتخاب‌شده؛
- تطبیق گروه برگشتی با گروه مورد انتظار در دادهٔ ساختگی؛
- p50، p95 و p99؛
- خطاهای HTTP و mismatchها.

متغیرهای لازم:
- `FRAHOOSH_STAGING_ONLY=I_CONFIRM_STAGING`
- `FRAHOOSH_STAGING_PROJECT_REF`
- `FRAHOOSH_STAGING_SUPABASE_URL`
- `FRAHOOSH_STAGING_LOGIN_MODE=processors`
- `FRAHOOSH_STAGING_PROCESSOR_URLS_JSON` (آرایهٔ دقیقاً سه URL)
- `FRAHOOSH_STAGING_ORIGIN`
- `FRAHOOSH_STAGING_TEST_USERS_JSON` (۲۴۲ حساب ساختگی با تقسیم ۸۳/۸۲/۷۷)

در حالت processors، کلید anon در runner لازم نیست؛ هر Worker کلید publishable مخصوص staging خود را نگه می‌دارد. برای baseline مستقیم، حالت `direct` و کلید anon staging لازم است.

این پوشه فقط کد و پیکربندی آزمایشی را اضافه می‌کند؛ هیچ Worker یا Supabaseای در این تغییر deploy یا تغییر داده نشده است.
