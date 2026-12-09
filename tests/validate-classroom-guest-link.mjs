import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../classroom/realtime.html", import.meta.url), "utf8");
const start = html.indexOf("async function postFunction(name,body){");
const end = html.indexOf("\nfunction resetActivityCounters", start);
assert.ok(start >= 0 && end > start, "shared Edge Function request helper must exist");
const helper = html.slice(start, end);

assert.match(helper, /const headers=\{"Content-Type":"application\/json","apikey":SUPABASE_KEY\}/, "anonymous requests must include only public API and content headers");
assert.match(helper, /if\(accessToken\)headers\.Authorization="Bearer "\+accessToken/, "Authorization must be added only for authenticated users");
assert.doesNotMatch(helper, /"Authorization":"Bearer "\+accessToken/, "anonymous guest requests must never send an empty Bearer header");
assert.match(helper, /catch\(networkError\)/, "network failures must be handled explicitly");
assert.match(helper, /ارتباط با سرور کلاس برقرار نشد/, "network failures must show a useful Persian message");
assert.match(helper, /کد "\+response\.status/, "HTTP failures must expose their status code");

console.log("Guest-link anonymous request and network-error checks passed.");
