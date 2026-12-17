(function (global) {
  "use strict";

  function normalize(value) {
    return String(value ?? "")
      .normalize("NFKC")
      .replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
      .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
      .replace(/ي/g, "ی")
      .replace(/ك/g, "ک")
      .trim()
      .toLowerCase();
  }

  function validProcessorUrls(values) {
    if (!Array.isArray(values) || values.length !== 3) return null;
    const urls = [];
    for (const value of values) {
      try {
        const url = new URL(value);
        if (url.protocol !== "https:" || !url.hostname.endsWith(".workers.dev") ||
            url.port || url.pathname !== "/login" || url.search || url.hash ||
            urls.includes(url.href)) return null;
        urls.push(url.href);
      } catch {
        return null;
      }
    }
    return urls;
  }

  function processorIndex(schoolCode, username) {
    const key = normalize(schoolCode) + "|" + normalize(username);
    // FNV-1a is used only for deterministic load spreading before authentication.
    // It is not a security control and never determines the student's trusted group.
    let hash = 0x811c9dc5;
    for (let index = 0; index < key.length; index++) {
      hash ^= key.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0) % 3;
  }

  const urls = validProcessorUrls(global.FRAHOOSH_LOGIN_PROCESSOR_URLS);
  global.FRAHOOSH_LOGIN_ROUTER = Object.freeze({
    isConfigured: Boolean(urls),
    processorIndex,
    selectEndpoint(schoolCode, username) {
      if (!urls || !normalize(schoolCode) || !normalize(username)) return null;
      return urls[processorIndex(schoolCode, username)];
    },
  });
})(window);
