function validIpv4(value) {
  const parts = value.split(".");
  return parts.length === 4 && parts.every((part) =>
    /^\d{1,3}$/.test(part) && Number(part) >= 0 && Number(part) <= 255
  );
}

function validIpv6(value) {
  if (!value.includes(":") || !/^[0-9a-f:.]+$/i.test(value)) return false;
  try {
    const parsed = new URL(`http://[${value}]/`);
    return parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]");
  } catch {
    return false;
  }
}

/**
 * Supabase's Cloudflare gateway supplies cf-connecting-ip for the end user.
 * Deliberately do not fall back to x-forwarded-for or caller-defined headers.
 */
export function getTrustedClientIp(headers) {
  const value = String(headers?.get?.("cf-connecting-ip") ?? "").trim();
  if (!value || value.length > 64 || value.includes(",")) return null;
  return validIpv4(value) || validIpv6(value) ? value : null;
}
