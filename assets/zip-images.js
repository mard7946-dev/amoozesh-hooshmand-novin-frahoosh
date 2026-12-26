(() => {
  "use strict";
  const MAX_ARCHIVE = 25 * 1024 * 1024;
  const MAX_TOTAL = 40 * 1024 * 1024;
  const MAX_ENTRY = 5 * 1024 * 1024;
  const MAX_FILES = 300;
  const IMAGE_EXT = /\.(jpe?g|png|webp)$/i;

  function fail(message) { throw new Error(message); }
  function u16(view, offset) { return view.getUint16(offset, true); }
  function u32(view, offset) { return view.getUint32(offset, true); }

  function imageType(bytes) {
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
    if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
    return "";
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream !== "function") fail("مرورگر شما از استخراج امن ZIP پشتیبانی نمی‌کند؛ مرورگر را به‌روز کنید.");
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch (_) {
      fail("یکی از فایل‌های فشرده داخل ZIP خراب یا ناسازگار است.");
    }
  }

  async function extract(file) {
    if (!file || !/\.zip$/i.test(file.name || "")) fail("لطفاً یک فایل با پسوند ZIP انتخاب کنید.");
    if (file.size > MAX_ARCHIVE) fail("حجم فایل ZIP نباید بیشتر از ۲۵ مگابایت باشد.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (u32(view, i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) fail("ساختار فایل ZIP معتبر نیست.");
    if (u16(view, eocd + 4) !== 0 || u16(view, eocd + 6) !== 0) fail("فایل ZIP چندبخشی پشتیبانی نمی‌شود.");
    const count = u16(view, eocd + 10);
    const directorySize = u32(view, eocd + 12);
    const directoryOffset = u32(view, eocd + 16);
    if (count > MAX_FILES) fail("ZIP بیش از ۳۰۰ فایل دارد؛ تعداد عکس‌ها را کاهش دهید.");
    if (directoryOffset + directorySize > eocd) fail("فهرست داخلی ZIP معتبر نیست.");

    const output = [];
    let offset = directoryOffset;
    let total = 0;
    for (let index = 0; index < count; index++) {
      if (offset + 46 > bytes.length || u32(view, offset) !== 0x02014b50) fail("فهرست داخلی ZIP ناقص یا خراب است.");
      const flags = u16(view, offset + 8);
      const method = u16(view, offset + 10);
      const compressedSize = u32(view, offset + 20);
      const uncompressedSize = u32(view, offset + 24);
      const nameLength = u16(view, offset + 28);
      const extraLength = u16(view, offset + 30);
      const commentLength = u16(view, offset + 32);
      const externalAttributes = u32(view, offset + 38);
      const localOffset = u32(view, offset + 42);
      const nameStart = offset + 46;
      if (nameStart + nameLength + extraLength + commentLength > bytes.length) fail("نام یکی از فایل‌های ZIP ناقص است.");
      const name = new TextDecoder("utf-8").decode(bytes.slice(nameStart, nameStart + nameLength));
      offset = nameStart + nameLength + extraLength + commentLength;

      if (!name || name.endsWith("/") || !IMAGE_EXT.test(name)) continue;
      if (name.startsWith("/") || name.includes("\\") || name.split("/").some(part => part === ".." || part === ".")) fail("مسیر غیرمجاز در ZIP شناسایی شد.");
      if ((externalAttributes >>> 16 & 0xf000) === 0xa000) fail("فایل پیوندی در ZIP مجاز نیست.");
      if (flags & 1) fail("ZIP رمزگذاری‌شده پشتیبانی نمی‌شود.");
      if (method !== 0 && method !== 8) fail("روش فشرده‌سازی یکی از فایل‌ها پشتیبانی نمی‌شود.");
      if (uncompressedSize > MAX_ENTRY || compressedSize > MAX_ENTRY) fail("حجم یکی از عکس‌ها بیشتر از ۵ مگابایت است.");
      total += uncompressedSize;
      if (total > MAX_TOTAL) fail("حجم مجموع عکس‌های ZIP نباید بیشتر از ۴۰ مگابایت باشد.");
      if (localOffset + 30 > bytes.length || u32(view, localOffset) !== 0x04034b50) fail("اطلاعات یکی از عکس‌ها در ZIP معتبر نیست.");
      const localNameLength = u16(view, localOffset + 26);
      const localExtraLength = u16(view, localOffset + 28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      if (dataStart + compressedSize > bytes.length) fail("داده یکی از عکس‌ها ناقص است.");
      const compressed = bytes.slice(dataStart, dataStart + compressedSize);
      const expanded = method === 0 ? compressed : await inflateRaw(compressed);
      if (expanded.length !== uncompressedSize) fail("اندازه یکی از عکس‌های استخراج‌شده با اطلاعات ZIP مطابقت ندارد.");
      const type = imageType(expanded);
      if (!type) fail("یکی از فایل‌ها پسوند عکس دارد اما محتوای آن تصویر معتبر نیست.");
      const ext = name.toLowerCase().split(".").pop();
      if ((ext === "png" && type !== "image/png") || ((ext === "jpg" || ext === "jpeg") && type !== "image/jpeg") || (ext === "webp" && type !== "image/webp")) {
        fail("پسوند و محتوای یکی از عکس‌ها با هم مطابقت ندارند.");
      }
      const filename = name.split("/").pop();
      output.push(new File([expanded], filename, { type, lastModified: Date.now() }));
    }
    if (!output.length) fail("در فایل ZIP هیچ عکس JPG، PNG یا WebP پیدا نشد.");
    return output;
  }

  window.FrahooshZipImages = { extract };
})();