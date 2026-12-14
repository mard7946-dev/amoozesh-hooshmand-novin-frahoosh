import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const scriptPath = path.resolve("scripts/audit-staging-schema-dump.mjs");

test("reports schema objects and review-sensitive SQL without claiming safety", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "frahoosh-schema-audit-"));
  const file = path.join(dir, "schema.sql");
  const sql = [
    "CREATE SCHEMA private;",
    "CREATE TABLE public.example (id uuid primary key);",
    "ALTER TABLE public.example ENABLE ROW LEVEL SECURITY;",
    "CREATE POLICY example_read ON public.example FOR SELECT USING (true);",
    "CREATE FUNCTION private.example_fn() RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1 $$;",
    "CREATE INDEX example_id_idx ON public.example (id);",
  ].join("\n");
  try {
    await writeFile(file, sql);
    const before = await readFile(file, "utf8");
    const result = spawnSync(process.execPath, [scriptPath, file], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.object_counts.tables, 1);
    assert.equal(report.object_counts.functions, 1);
    assert.equal(report.object_counts.policies, 1);
    assert.ok(report.findings.some(item => item.code === "security-definer"));
    assert.ok(report.findings.some(item => item.code === "permissive-true-policy"));
    assert.equal(report.verdict, "REVIEW_REQUIRED");
    assert.equal(await readFile(file, "utf8"), before, "the input file must remain unchanged");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("blocks possible row data and redacts credential-like values", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "frahoosh-schema-audit-"));
  const file = path.join(dir, "unsafe.sql");
  const secret = "super-secret-value-123456";
  try {
    await writeFile(file, [
      "INSERT INTO public.example VALUES ('private-row');",
      "SELECT 'SUPABASE_SERVICE_ROLE_KEY=super-secret-value-123456';",
      "SELECT 'postgres://admin:secret@db.example.invalid:5432/postgres';",
    ].join("\n"));
    const result = spawnSync(process.execPath, [scriptPath, file], { encoding: "utf8" });
    assert.equal(result.status, 2);
    assert.ok(result.stdout.includes("possible-row-data"));
    assert.ok(result.stdout.includes("possible-secret"));
    assert.ok(!result.stdout.includes(secret));
    assert.ok(!result.stdout.includes("admin:secret"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("rejects URLs, stdin and missing file arguments", () => {
  for (const args of [[], ["https://example.invalid/schema.sql"], ["-"]]) {
    const result = spawnSync(process.execPath, [scriptPath, ...args], { encoding: "utf8" });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Usage:/);
  }
});

test("never imports network, database, shell or SQL execution clients", async () => {
  const source = await readFile(scriptPath, "utf8");
  assert.doesNotMatch(source, /from\s+["'](?:node:)?(?:https?|http|net|tls|child_process|pg|postgres|@supabase\/supabase-js)["']/);
  assert.doesNotMatch(source, /\b(?:fetch|exec|spawn|connect|createClient)\s*\(/);
});
