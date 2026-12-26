import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { File } from "node:buffer";

const zipSource = readFileSync("assets/zip-images.js", "utf8");
const page = readFileSync("exam-entry-cards.html", "utf8");
const sandbox = { window: {}, DecompressionStream, Blob, Response, TextDecoder, Uint8Array, DataView, File, Date, Error, Math, String };
vm.runInNewContext(zipSource, sandbox);
const extract = sandbox.window.FrahooshZipImages.extract;

function storedZip(name, payload) {
  const nameBytes = new TextEncoder().encode(name);
  const local = new Uint8Array(30 + nameBytes.length + payload.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint16(8, 0, true);
  lv.setUint32(18, payload.length, true);
  lv.setUint32(22, payload.length, true);
  lv.setUint16(26, nameBytes.length, true);
  local.set(nameBytes, 30);
  local.set(payload, 30 + nameBytes.length);

  const central = new Uint8Array(46 + nameBytes.length);
  const cv = new DataView(central.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(4, 20, true);
  cv.setUint16(6, 20, true);
  cv.setUint32(20, payload.length, true);
  cv.setUint32(24, payload.length, true);
  cv.setUint16(28, nameBytes.length, true);
  central.set(nameBytes, 46);

  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, central.length, true);
  ev.setUint32(16, local.length, true);
  const bytes = new Uint8Array(local.length + central.length + end.length);
  bytes.set(local, 0);
  bytes.set(central, local.length);
  bytes.set(end, local.length + central.length);
  return new File([bytes], "photos.zip", { type: "application/zip" });
}

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const extracted = await extract(storedZip("123.jpg", jpeg));
assert.equal(extracted.length, 1);
assert.equal(extracted[0].name, "123.jpg");
assert.equal(extracted[0].type, "image/jpeg");

await assert.rejects(() => extract(new File(["not a zip"], "broken.zip")), /ZIP/);
await assert.rejects(() => extract(storedZip("../123.jpg", jpeg)), /مسیر غیرمجاز/);
assert.match(page, /accept="\.zip,application\/zip,application\/x-zip-compressed"/);
assert.match(page, /بارگذاری گروهی عکس دانش‌آموزان با ZIP/);
assert.match(page, /انتساب به دانش‌آموز/);
assert.match(page, /اجازهٔ جایگزینی عکس قبلی/);
console.log("Exam entry-card ZIP extraction and upload UI checks passed.");
