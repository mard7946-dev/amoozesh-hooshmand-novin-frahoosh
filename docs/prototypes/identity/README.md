# نمونه‌سازی ایزولهٔ سه درگاه ورود با Keycloak

**این محیط فقط برای آزمایش محلی است و آمادهٔ استفادهٔ واقعی نیست.** هیچ اتصال به Supabase، Cloudflare، دامنه یا حساب واقعی مدرسه ندارد.

## معماری آزمایش

- سه درگاه ورودی مستقل روی پورت‌های محلی 8081، 8082 و 8083؛
- یک front door روی پورت 8080 با توزیع least-connections؛
- یک مرجع هویت OIDC مشترک با Keycloak و PostgreSQL؛
- یک relying-party محلی روی پورت 8090 با Authorization Code + PKCE؛
- اعتبارسنجی سمت سرور state، nonce، PKCE، امضای RS256، kid، issuer، audience و زمان اعتبار؛
- کوکی نشست HttpOnly/SameSite=Lax؛ هیچ JWT در مرورگر یا کوکی نشست ذخیره نمی‌شود.

سه درگاه فقط لایهٔ ورودی مستقل‌اند. Keycloak و PostgreSQL مشترک‌اند؛ این نمونه سه موتور مستقل یا سه برابر ظرفیت را اثبات نمی‌کند.

## اجرای محلی

پیش‌نیاز: Docker، Docker Compose، Node.js نسخهٔ ۲۰ یا جدیدتر و npm.

1. فایل .env.example را به .env کپی و فقط رمزهای تصادفی مخصوص محیط محلی را جایگزین کنید.
2. وابستگی‌ها را نصب کنید: npm install و npx playwright install chromium
3. کاربر ساختگی بسازید:

    export POC_TEST_USERNAME=frahoosh-poc-student
    export POC_TEST_PASSWORD="$(openssl rand -hex 24)"
    node scripts/create-synthetic-user.mjs

4. سرویس‌ها را اجرا کنید: docker compose up -d
5. relying-party محلی را اجرا کنید: npm run start
6. در مرورگر محلی به http://127.0.0.1:8090 بروید.

## آزمون‌ها

    npm run check
    npm test
    POC_LIVE=1 npm test
    POC_BROWSER=1 npm test

## مرحلهٔ آماده‌سازی اتصال به Supabase Staging

این مرحله فقط ابزار و fixture آزمایشی را آماده می‌کند. **هیچ تنظیم Supabase یا SQL در این commit اجرا نشده است.** پروژهٔ staging هنوز bootstrap کامل schema ندارد؛ این fixture جایگزین bootstrap نیست. فقط مدیر بزرگسال مجاز مدرسه باید مراحل staging را پس از بررسی baseline انجام دهد.

مستندات رسمی Custom OIDC در Supabase الزام می‌کند issuer دقیقاً HTTPS باشد، discovery و JWKS معتبر ارائه شود، JWT با کلید نامتقارن و kid امضا شود و access token دارای role=authenticated باشد. سیاست RLS نیز باید هم sub و هم issuer را محدود کند.

### مراحل staging (فقط دو حساب کاملاً ساختگی)

1. برای Keycloak یک issuer عمومی HTTPS اختصاصی staging فراهم کنید؛ issuer محلی HTTP قابل استفاده در Supabase Cloud نیست.
2. دو حساب ساختگی ایجاد کنید؛ از حساب دانش‌آموز، دبیر یا والد استفاده نکنید.
3. مدیر مجاز، Custom OIDC را در Authentication > Sign In / Providers > Third-Party Auth فقط در پروژه staging ثبت کند.
4. claim با مقدار role=authenticated را به access token اضافه کنید و sub یکتای هر دو حساب را ثبت کنید.
5. فقط پس از تکمیل و تأیید baseline، فایل supabase-third-party-auth-fixture.sql را روی staging اجرا کنید. دو placeholder آن باید با issuer دقیق و sub حساب ساختگی اول جایگزین شوند.
6. با access token دو حساب ساختگی smoke test را اجرا کنید. توکن‌ها فقط از متغیر محیطی خوانده می‌شوند و چاپ نمی‌شوند:

    SUPABASE_URL=https://<staging-ref>.supabase.co \
    SUPABASE_PUBLISHABLE_KEY=<staging-publishable-key> \
    SUPABASE_POC_EXPECTED_ISSUER=https://<keycloak-host>/realms/frahoosh-poc \
    SUPABASE_POC_PRIMARY_SUB=<synthetic-user-1-sub> \
    SUPABASE_POC_SECONDARY_SUB=<synthetic-user-2-sub> \
    SUPABASE_POC_PRIMARY_ACCESS_TOKEN=<synthetic-user-1-access-token> \
    SUPABASE_POC_SECONDARY_ACCESS_TOKEN=<synthetic-user-2-access-token> \
    node scripts/verify-supabase-third-party-auth.mjs

موفقیت یعنی Supabase هویت اول را بپذیرد و ردیف آزمایشی او را فقط به خودش نشان دهد؛ هویت دوم باید پاسخ خالی بگیرد. پیش‌بررسی محلی claimها جای اعتبارسنجی امضا و RLS سمت Supabase را نمی‌گیرد.

### پاک‌سازی

پس از ثبت نتیجه و با تأیید مدیر مجاز، supabase-third-party-auth-teardown.sql را فقط در staging اجرا کنید.

## محدودیت‌ها

- صفحهٔ آزمایشی هنوز به portal.html متصل نشده است.
- OIDC هنوز به Supabase متصل یا در staging اجرا نشده؛ smoke test و SQL فقط آماده شده‌اند.
- نقش مدرسه، عضویت، اشتراک، کلاس و مجوزهای واقعی هنوز بررسی نشده‌اند.
- مسیر پشتیبان Supabase Auth، چرخهٔ رمز، لغو دسترسی و بازیابی نشست هنوز پیاده‌سازی یا اثبات نشده‌اند.
- آزمون بار ۲۴۲ کاربر و خرابی مستقل هر گره هنوز انجام نشده است.
- پیکربندی HTTP و start-dev فقط برای loopback محلی است و برای اینترنت عمومی یا تولید ممنوع است.

## توقف محیط

    docker compose down
    docker compose down -v

فرمان دوم volume پایگاه دادهٔ محلی همین نمونه را حذف می‌کند.
