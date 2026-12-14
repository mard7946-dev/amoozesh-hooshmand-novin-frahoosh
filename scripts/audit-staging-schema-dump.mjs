#!/usr/bin/env node
/**
 * Local-only, heuristic review of a Supabase schema-only SQL dump.
 *
 * This tool reads one local file. It does not connect to databases, execute SQL,
 * upload files, modify the input, or prove that a dump is safe.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const MAX_BYTES = 50 * 1024 * 1024;

function redact(value) {
  return String(value)
    .replace(/(postgres(?:ql)?:\/\/)[^\s'"]+/gi, "$1[REDACTED]")
    .replace(/(https?:\/\/)[^\s'"]+/gi, "$1[REDACTED]")
    .replace(/(eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g, "[JWT REDACTED]")
    .replace(/(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----)/g, "$1[REDACTED]$2");
}

function countMatches(source, pattern) {
  return [...source.matchAll(pattern)].length;
}

function analyzeSql(sql) {
  const findings = [];
  const add = (severity, code, message, count = 1) => {
    if (count > 0) findings.push({ severity, code, count, message });
  };

  const dataStatements = countMatches(sql, /^\s*(?:INSERT\s+INTO|COPY\s+[^;\n]+\s+FROM\s+stdin)\b/gim);
  add("blocker", "possible-row-data", "Possible row-data statements found; confirm this is schema-only.", dataStatements);

  const credentialPatterns = [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
    /\b(?:SUPABASE_SERVICE_ROLE_KEY|SERVICE_ROLE_KEY|JWT_SECRET|DATABASE_PASSWORD)\b\s*(?:=|:)\s*['"]?[^\s'",;]{8,}/gi,
    /\bpostgres(?:ql)?:\/\/[^\s'"]+:[^\s'"]+@/gi,
    /\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  ];
  const credentialCount = credentialPatterns.reduce((total, pattern) => total + countMatches(sql, pattern), 0);
  add("blocker", "possible-secret", "Credential-like material found; do not share or restore this file until reviewed.", credentialCount);

  add("review", "security-definer", "Review SECURITY DEFINER functions, ownership, search_path and EXECUTE grants.",
    countMatches(sql, /\bSECURITY\s+DEFINER\b/gi));
  add("review", "permissive-true-policy", "Review policies using an unconditional true expression and their tenant boundaries.",
    countMatches(sql, /\b(?:USING|WITH\s+CHECK)\s*\(\s*true\s*\)/gi));
  add("review", "broad-grant", "Review grants to PUBLIC, anon or authenticated against least-privilege requirements.",
    countMatches(sql, /\bGRANT\b[^;]*\bTO\s+(?:PUBLIC|anon|authenticated)\b/gi));
  add("review", "external-endpoint", "Review embedded HTTP(S) endpoints; redact internal or production destinations.",
    countMatches(sql, /https?:\/\/[^\s'")]+/gi));
  add("review", "managed-schema-reference", "Review references to Supabase-managed schemas; do not recreate managed objects blindly.",
    countMatches(sql, /\b(?:auth|storage|realtime|vault)\s*\./gi));

  const schemas = [...new Set([...sql.matchAll(/^\s*CREATE\s+SCHEMA\s+(?:IF\s+NOT\s+EXISTS\s+)?["']?([a-zA-Z_][\w$]*)/gim)].map(match => match[1]))].sort();
  const summary = {
    input: "local-file",
    bytes: Buffer.byteLength(sql, "utf8"),
    object_counts: {
      schemas: countMatches(sql, /^\s*CREATE\s+SCHEMA\b/gim),
      tables: countMatches(sql, /^\s*CREATE\s+TABLE\b/gim),
      functions: countMatches(sql, /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\b/gim),
      policies: countMatches(sql, /^\s*CREATE\s+POLICY\b/gim),
      indexes: countMatches(sql, /^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\b/gim),
      triggers: countMatches(sql, /^\s*CREATE\s+TRIGGER\b/gim),
    },
    schemas,
    findings,
    verdict: findings.some(item => item.severity === "blocker") ? "BLOCKED_REVIEW_REQUIRED" :
      findings.length ? "REVIEW_REQUIRED" : "NO_PATTERN_MATCHES_NOT_A_SAFETY_CERTIFICATE",
  };
  return summary;
}

async function main(argv) {
  const input = argv[2];
  if (!input || argv.length !== 3 || /^[a-z][a-z0-9+.-]*:\/\//i.test(input) || input === "-") {
    console.error("Usage: node scripts/audit-staging-schema-dump.mjs <local-sql-file>");
    process.exitCode = 2;
    return;
  }
  const absolutePath = path.resolve(input);
  let buffer;
  try {
    buffer = await readFile(absolutePath);
  } catch {
    console.error("Cannot read the specified local SQL file.");
    process.exitCode = 2;
    return;
  }
  if (buffer.length === 0 || buffer.length > MAX_BYTES) {
    console.error("Input must be a non-empty local SQL file no larger than 50 MiB.");
    process.exitCode = 2;
    return;
  }
  const report = analyzeSql(buffer.toString("utf8"));
  console.log(JSON.stringify(report, null, 2));
  if (report.verdict === "BLOCKED_REVIEW_REQUIRED") process.exitCode = 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await main(process.argv);
}

export { analyzeSql };
