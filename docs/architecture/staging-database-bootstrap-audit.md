# Frahoosh staging database bootstrap audit

**Scope:** read-only metadata audit of the production Supabase project and the newly created `frahoosh-login-staging` project. This document does not authorize or perform a production change, data copy, migration, Edge Function deployment, or secret transfer.

## Verified project state

| Item | Production/source | Staging |
|---|---|---|
| Project ref | `gtmmllcxhdejwjjnyzrh` | `wywxgdgvweujfrvyozjw` |
| Region | `ap-southeast-1` | `eu-west-1` |
| Postgres | 17.6.1.155 (major 17) | 17.12.0.002 (major 17) |
| Project state | ACTIVE_HEALTHY | ACTIVE_HEALTHY |
| Public tables | 213 | 0 |
| Applied migration records | 260 | 0 |

No application table rows, Auth user records, storage objects, passwords, API keys, or secret values were read.

## Source schema inventory

Read-only catalog queries found:

- 213/213 public tables have Row Level Security enabled.
- 1,782 public RLS policies: 705 SELECT, 179 INSERT, 166 UPDATE, 159 DELETE, and 573 ALL.
- 337 public triggers.
- 104 functions across the `public` and `private` schemas.
- 699 public indexes and 1,876 public constraints.
- No public views or public enum types were found.
- Seven installed extensions: `pg_cron`, `pg_net`, `pg_stat_statements`, `pgcrypto`, `plpgsql`, `supabase_vault`, and `uuid-ossp`.
- 40 active deployed Edge Functions.
- Nine Storage buckets; all nine are private. The `storage.objects` schema has 15 policies (6 SELECT, 5 INSERT, 4 DELETE).
- The custom `private` schema contains authorization, tenant, membership, subscription, and other helper functions. It is required for a faithful schema baseline.

The current database linter also reports SECURITY DEFINER function exposure warnings, including 47 functions executable by the `authenticated` role. This is not a reason to silently change production permissions. A staging snapshot must preserve the reviewed grants and policies exactly, and the warnings should be assessed separately.

## Migration-history drift

The repository's `main` branch contains 74 migration files, while production records 260 applied migrations.

- 61 repository migrations have a semantic-name match in production history, although timestamps/versions are not consistently identical.
- 13 repository migration filenames have no exact semantic-name match in the production history.
- 199 production history entries have no matching migration filename in the current repository directory.

A catalog check confirmed that the intended schema objects for the 13 unmatched repository migrations are already present in production (including the relevant profile columns, discipline audit/adjustment objects, classroom registry/verification/invite/attendance objects, parent relationship field/check, exam-seat identity sequence, tenant trigger function, and classroom board bucket configuration). This confirms object presence, not every historical data-side effect or every grant/policy detail.

**Conclusion:** applying the current 74-file migration directory directly to the empty staging project is unsafe. It can replay duplicate DDL, miss historical changes that no longer exist in the repository, and leave the staging schema different from production. Do not run `supabase db push` against the empty staging project with the current migration folder.

## Storage inventory (metadata only)

All buckets are private:

| Bucket | Limit |
|---|---:|
| `assignment-files` | 10 MiB |
| `assignment-submissions` | 10 MiB |
| `classroom-board-files` | 15 MiB |
| `finance-documents` | 20 MiB |
| `frahoosh-message-files` | 5 MiB |
| `online-class-files` | 50 MiB |
| `school-bulletin-files` | 8 MiB |
| `school-library-files` | 25 MiB |
| `student-photos` | 5 MiB |

Bucket metadata and the 15 Storage RLS policies are not included in the normal schema dump because Supabase-managed `storage` schema is excluded. No file objects should be copied to login staging.

## Safe staging bootstrap plan

1. **Keep staging empty for now.** Do not replay the current repository migrations and do not copy production data.
2. **Create a schema-only source snapshot in a trusted environment.** Use the official Supabase CLI dump against the confirmed source project. Do not use `--data-only` or `--role-only`. Keep the connection string and dump private; never paste credentials into chat or commit the dump.
3. **Review the dump before restore.** Confirm it includes the required application schemas (`public` and `private`), tables, constraints, indexes, functions, triggers, RLS policies, grants, sequences, and default privileges. Supabase's normal dump excludes managed schemas such as `auth`, `storage`, and extension-managed schemas, and excludes data and custom roles. Do not attempt to recreate Supabase-managed schemas.
4. **Build a dedicated staging baseline lineage.** Use a clean staging-only migration directory/configuration containing the reviewed baseline, rather than replaying the current 74 historical files. Reconcile migration tracking only after comparing the baseline against the source catalog. Do not mark migrations applied merely to silence a CLI warning.
5. **Recreate Storage metadata separately.** Add only the nine private bucket definitions and the reviewed `storage.objects` policies needed by the test. Do not copy Storage objects or production files.
6. **Configure Auth separately.** Keep the staging project's own Auth service, JWT/API keys, redirect URLs, and settings. Do not copy `auth.users`, password hashes, sessions, refresh tokens, production JWT secrets, or service-role keys.
7. **Deploy only the staging login functions needed by the prototype.** Start with `login-by-username` and `school-portal-login` plus their reviewed dependencies, using staging-only secrets and the current repository source. Do not copy production secrets or deploy all 40 functions by default.
8. **Create fabricated staging identities only.** Use synthetic school, account, membership, subscription, and student records. Test tenant isolation, role checks, subscription checks, Persian/Arabic normalization, cross-group spoofing, failure handling, and concurrent login load. No real student or teacher records.
9. **Verify before any broader staging use.** Compare schema object counts, RLS/policy/grant behavior, function signatures, trigger definitions, Storage privacy, Edge Function versions, and login responses. Record p50/p95/p99 latency and confirm no request is sent to production.

## Tooling limitation / remaining prerequisite

The connected Supabase interface used for this audit provides read-only catalog SQL, migration history, project metadata, and function metadata, but it does not provide a downloadable `pg_dump` artifact or a secure source database connection string to this workflow. Therefore, a complete source schema snapshot cannot safely be manufactured from partial catalog queries. The next technical step requires a trusted CLI export from the source project, handled privately by an authorized project administrator or an approved secure CI runner. The database password must not be sent in chat.

## Official Supabase references

- [Supabase CLI: db dump](https://supabase.com/docs/reference/cli/supabase-db-dump)
- [Supabase backup and restore using the CLI](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)
- [Supabase database migrations](https://supabase.com/docs/guides/deployment/database-migrations)

## Change log

- Read-only inspection only.
- No SQL DDL/DML, migration, seed, Edge Function deployment, Worker deployment, secret change, or production portal change was performed.
