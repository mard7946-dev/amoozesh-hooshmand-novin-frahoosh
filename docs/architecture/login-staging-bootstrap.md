# Login staging bootstrap — prerequisite audit

Status: **blocked pending a reviewed schema-only export from an authorized school administrator**.

Target staging project (created separately from production):
- Project ref: `wywxgdgvweujfrvyozjw`
- Name: `frahoosh-login-staging`
- Expected use: fabricated login accounts only; no real student/parent/teacher records.

## Why the empty project cannot receive the current migration chain yet

The repository currently contains 75 SQL migration files, but no complete initial schema snapshot and no `supabase/seed.sql`.

The earliest checked-in migration, `20261029093000_user_profile_fields.sql`, starts with `ALTER TABLE public.teachers` and `ALTER TABLE public.staff`; it assumes those tables already exist. The login RPC added in `20261212100000_aggregate_school_portal_login_lookups.sql` also depends on pre-existing tables including:

- `public.schools`
- `public.account_settings`
- `public.school_memberships`
- `public.school_subscriptions`
- `public.students`

Therefore, pushing the 75 migrations to the new empty project is not a valid bootstrap strategy. Do not run them against the empty staging project until a baseline is established.

## Required administrator-only preparation

An authorized adult school/Supabase administrator must create a **schema-only** export from the source project using the Supabase CLI v3 workflow. Check the installed version and `supabase db dump --help` first. The standard `supabase db dump` command excludes data by default; do not add `--data-only` or `--role-only`. CLI v3 requires explicit remote targeting for hosted projects.

Example (run only by the authorized administrator in a private local workspace):

```sh
supabase db dump --file ./frahoosh-schema-only.sql --remote
```

Before running, the authorized administrator must link the private workspace to the source project they verified directly in the dashboard. The CLI prints the resolved target; stop if it is not the intended source project. Never run this from the public repository workspace or upload the raw dump.

Important:
- This command does not export table rows by default.
- Supabase-managed schemas such as `auth` and `storage` are excluded from the standard dump; the staging project supplies its own managed Auth/Storage services.
- The dump may contain custom SQL functions, policies, triggers, and schema details. Keep it private; do not commit it to this repository, publish it, or send database passwords/API secrets with it.
- Do not export production data, Auth users, Storage objects, or real account credentials.
- Do not restore the dump yet. First review it for embedded secrets and compatibility, then prepare a staging-only bootstrap and migration-history plan.

## Work that remains intentionally unperformed

- No query, migration, seed, Auth user, or Edge Function has been applied to the staging project.
- No production Supabase project has been queried or changed.
- No Cloudflare Worker has been deployed or configured.
- No production portal, GitHub Pages, or live secrets have been changed.

See also [the staging schema baseline runbook](./staging-schema-baseline-runbook.md) for the full review checklist, isolated staging migration-history strategy, and synthetic validation gates.\n\n## After the reviewed schema-only export is available

1. Compare the schema snapshot against all 75 repository migrations and identify which migrations are already represented in the snapshot.
2. Design a safe baseline/migration-history strategy so existing migrations are not accidentally replayed over an already-current schema.
3. Prepare a minimal synthetic school, active subscription, roster, memberships, and 242 fabricated Auth/account records (83/82/77 groups) using only test identifiers.
4. Test the login Edge Function against staging with the same role, tenant, membership, subscription, and roster checks.
5. Only after direct login passes, configure and deploy the three staging Workers and compare direct versus processor p50/p95/p99.

## References

- Supabase database dump CLI: https://supabase.com/docs/reference/cli/global-flags
- Supabase database migrations: https://supabase.com/docs/guides/deployment/database-migrations
- Supabase environment management: https://supabase.com/docs/guides/deployment/managing-environments
