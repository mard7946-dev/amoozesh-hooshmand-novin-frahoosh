# سرویس آزمایشی همکاری تختهٔ فراهوش

این پوشه یک سرویس مستقل برای همکاری زندهٔ تخته است. هیچ‌یک از فایل‌های کلاس فعال، LiveKit، Supabase یا برنامهٔ هفتگی را تغییر نمی‌دهد.

## معماری

- یک Cloudflare Durable Object با شناسهٔ قطعی برای هر اتاق؛ وضعیت هر کلاس در SQLite همان اتاق نگهداری می‌شود.
- Worker فقط توکن کوتاه‌عمر امضاشده را می‌پذیرد. توکن باید از یک backend مورداعتماد فراهوش صادر شده باشد.
- مرورگر با Bearer token به \`POST /api/tickets\` درخواست می‌زند. Worker امضا/issuer/audience/زمان/نقش/شناسهٔ اتاق را بررسی می‌کند و یک بلیت تصادفی یک‌بارمصرف با عمر حداکثر ۹۰ ثانیه می‌سازد.
- WebSocket فقط با همان بلیت یک‌بارمصرف وصل می‌شود. توکن اصلی در URL یا WebSocket query قرار نمی‌گیرد. بلیت‌های منقضی و شناسه‌های توکن مصرف‌شده نیز در درخواست‌های بعدی پاک‌سازی می‌شوند.
- وضعیت تخته پیش از broadcast در SQLite ذخیره می‌شود. با اتصال مجدد، snapshot آخر فرستاده می‌شود.
- نقش دانش‌آموز به‌صورت پیش‌فرض فقط‌خواندنی است. تنها دبیر متصل می‌تواند با پیام \`permission.set\` نوشتن یک دانش‌آموز را موقتاً فعال/غیرفعال کند؛ سرور مجوز را روی هر پیام نوشتن بررسی می‌کند.
- صفحهٔ جدید، پاک‌کردن صفحه، جایگزینی کامل وضعیت تخته و تغییر مجوز فقط برای دبیر مجاز است.
- WebSocket از Hibernation API استفاده می‌کند و attachment اتصال برای بازسازی نقش/مجوز بعد از hibernation نگهداری می‌شود.

## قرارداد توکن اتاق

توکن JWT با الگوریتم HS256 و کلید محرمانهٔ حداقل ۳۲ بایت صادر می‌شود. کلید فقط باید در backend صادرکننده و secret سرویس Worker باشد و هرگز به مرورگر ارسال نشود.

Claims الزامی:

| Claim | توضیح |
|---|---|
| \`iss\` | \`frahoosh-classroom\` |
| \`aud\` | \`frahoosh-board\` |
| \`sub\` | شناسهٔ داخلی کاربر، نه کدملی |
| \`room\` | شناسهٔ تصادفی و غیرقابل حدس اتاق، حداقل ۲۰ نویسه |
| \`role\` | فقط \`teacher\` یا \`student\` |
| \`iat\`, \`exp\` | زمان صدور و انقضا؛ عمر حداکثر ۱۰ دقیقه |
| \`jti\` | شناسهٔ یکتای توکن |

ادعای \`can_write\` از توکن دانش‌آموز پذیرفته نمی‌شود. مجوز نوشتن دانش‌آموز فقط از نشست تأییدشدهٔ دبیر و پیام سمت‌سرور \`permission.set\` تغییر می‌کند.

### نمونهٔ صدور توکن در backend مورداعتماد (Node.js)

این کد فقط در backend امن اجرا می‌شود؛ هرگز در HTML، GitHub Pages یا مرورگر قرار نگیرد:

\`\`\`js
import { webcrypto } from "node:crypto";

const enc = new TextEncoder();
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");

export async function issueBoardToken({ userId, roomId, role }, secret) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = b64url(enc.encode(JSON.stringify({
    iss: "frahoosh-classroom",
    aud: "frahoosh-board",
    sub: userId,
    room: roomId,
    role,
    iat: now,
    exp: now + 300,
    jti: webcrypto.randomUUID(),
  })));
  const key = await webcrypto.subtle.importKey(
    "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const signature = await webcrypto.subtle.sign("HMAC", key, enc.encode(header + "." + payload));
  return header + "." + payload + "." + b64url(new Uint8Array(signature));
}
\`\`\`

این نمونهٔ صدور، هنوز به احراز هویت/برنامهٔ هفتگی واقعی فراهوش وصل نشده است. backend باید پیش از صدور توکن، هویت دبیر/دانش‌آموز، مدرسه، کلاس مجاز و زنگ فعال را مستقلاً بررسی کند.

## اجرای محلی

از Node.js 22 استفاده کنید:

\`\`\`sh
npm run validate
\`\`\`

برای اجرای محلی Worker با Wrangler، ابتدا فایل محلی \`.dev.vars\` بسازید (این فایل را commit نکنید):

\`\`\`dotenv
ROOM_TOKEN_SECRET=replace-with-at-least-32-random-bytes
\`\`\`

سپس:

\`\`\`sh
npx wrangler dev --port 8787
\`\`\`

برای تست مرورگر، مقدار \`ALLOWED_ORIGINS\` باید دقیقاً با origin صفحهٔ تست یکی باشد. برای استقرار واقعی باید دامنهٔ دقیق صفحهٔ مجاز تنظیم شود و secret از طریق سازوکار امن Cloudflare ثبت شود.

## پروتکل WebSocket

- \`board.snapshot\`: snapshot کامل و revision فعلی.
- \`board.state.request\`: درخواست snapshot.
- \`board.item.add\`: افزودن یک عنصر برداری به صفحه.
- \`board.page.add\`: افزودن صفحه (فقط دبیر).
- \`board.page.clear\`: پاک‌کردن صفحه (فقط دبیر).
- \`board.state.replace\`: جایگزینی کامل وضعیت، برای undo/redo کنترل‌شدهٔ دبیر.
- \`permission.set\`: تغییر مجوز نوشتن یک دانش‌آموز متصل (فقط دبیر).
- \`permission.updated\`: اعلام تغییر مجوز به شرکت‌کنندگان.
- \`ack\` و \`error\`: پاسخ به عملیات.

محدودیت‌های محافظتی نمونه: حداکثر ۸۰ اتصال در هر اتاق، ۱۰۰ پیام در ۱۰ ثانیه برای هر اتصال، حداکثر ۱ مگابایت برای هر پیام، حداکثر ۵ مگابایت برای snapshot و سقف‌های محدود برای تعداد صفحه/عنصر/مختصات.

## محدودیت‌ها و موارد تکمیل‌نشده

- ماژول مرورگر `src/client.mjs` و اتصال اختیاری صفحهٔ تختهٔ بزرگ نیز اضافه شده‌اند. صفحه فقط وقتی متصل می‌شود که endpoint در meta tag تنظیم شده و backend مورداعتماد، توکن را در fragment با نام `room-token` تحویل داده باشد.
- این سرویس در این PR فقط کد و آزمون خودکار است؛ هنوز deploy نشده و هیچ Worker/SQLite migration در حساب Cloudflare ایجاد نشده است.
- صدور توکن در backend فراهوش، اتصال به برنامهٔ هفتگی، مدرسه/کلاس/زنگ و مجوزهای واقعی هنوز انجام نشده است.
- اتصال کلاینت به صفحهٔ تختهٔ بزرگ و آزمون end-to-end دو مرورگر هنوز باید انجام شود.
- تصاویر کوچک data URL تا سقف محدود در وضعیت تخته جا می‌گیرند؛ فایل‌های بزرگ و PDF چندصفحه‌ای برای همکاری پایدار به pipeline جداگانهٔ ذخیره‌سازی (مثلاً object storage) نیاز دارند. PDF/Office فعلاً از این سرویس به‌عنوان فایل اشتراکی پشتیبانی نمی‌شود.
- سقف ۸۰ اتصال یک حد محافظتی نمونه است، نه ادعای ظرفیت. آزمون بار ۹ اتاق هم‌زمان، حدود ۲۵۰ شرکت‌کننده، تأخیر، قطع و اتصال مجدد، hibernation و هزینه هنوز انجام نشده است.
- Worker به‌صورت پیش‌فرض workers.dev و preview URL عمومی را غیرفعال کرده و هیچ workflow خودکاری برای deploy این پوشه وجود ندارد.
