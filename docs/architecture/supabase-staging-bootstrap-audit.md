# ممیزی ساختار Supabase و طرح آماده‌سازی محیط آزمایشی ورود

تاریخ بررسی: ۱۴۰۵/۰۹/۲۲ (۲۰۲۶-۱۲-۱۳)

## محدوده و ایمنی بررسی

- فقط فرادادهٔ ساختاری پایگاه اصلی بررسی شد؛ هیچ ردیف دانش‌آموز، والد، دبیر، حساب کاربری یا اطلاعات ورود خوانده نشد.
- هیچ تغییری در پایگاه اصلی یا محیط آزمایشی اعمال نشد.
- هیچ migration، seed، کاربر Auth، Edge Function، secret یا تنظیم Storage کپی یا اجرا نشد.
- این سند برای بررسی در شاخهٔ آزمایشی است و مجوز انتشار یا اجرای migration محسوب نمی‌شود.

## وضعیت مشاهده‌شده

| مورد | پایگاه اصلی | محیط آزمایشی |
|---|---:|---:|
| جدول‌های public | ۲۱۳ | ۰ |
| سابقهٔ migration | ۲۶۰ | ۰ |
| فایل migration موجود در مخزن (ممیزی قبلی مخزن) | ۷۵ | — |

در پایگاه اصلی همچنین این موارد در کاتالوگ PostgreSQL مشاهده شد:

- ۰ view در schema عمومی
- ۷۹ تابع در schema عمومی
- ۳۳۷ ردیف رویداد trigger در metadata
- ۱٬۷۸۲ policy در schema عمومی
- ۶۹۹ index
- ۱٬۸۷۶ constraint
- ۱ sequence عمومی
- ۰ enum عمومی
- هیچ‌یک از ۲۱۳ جدول عمومی فاقد فعال‌بودن RLS نبود.

توجه: شمار triggerها از ردیف‌های metadata مربوط به رویداد trigger به دست آمده و لزوماً معادل تعداد triggerهای یکتا نیست.

آخرین migration ثبت‌شده در پایگاه اصلی:
- version: `20261212075005`
- name: `aggregate_school_portal_login_lookups`

در تاریخچهٔ migration، دو نام migration بیش از یک بار دیده شدند:
- `20261002095000_declare_teacher_exam_share_owner_column`
- `add_weekday_to_online_classes`

این مورد به‌تنهایی خطا نیست، اما هنگام تطبیق تاریخچه با فایل‌ها باید versionها و نام‌ها جداگانه بررسی شوند.

## یافته‌های امنیتی مهم برای bootstrap

۱. تمام ۲۱۳ جدول عمومی RLS فعال دارند؛ بااین‌حال این موضوع به‌تنهایی اثبات نمی‌کند که policyها درست و محدودکننده‌اند.

۲. هشت policy از نوع SELECT با شرط `USING (true)` برای نقش authenticated مشاهده شد:
- activity_offers
- art_competitions
- cultural_competitions
- exam_schedule
- morning_ceremony
- program_activations
- school_events
- sport_competitions

این policyها ممکن است برای داده‌های عمومیِ قابل‌مشاهدهٔ کاربران واردشده طراحی شده باشند. چون policyهای permissive در PostgreSQL می‌توانند با OR ترکیب شوند، قبل از انتقال باید ستون‌های tenant و سایر policyهای هر جدول بررسی شوند تا ناخواسته مرز مدرسه‌ها تضعیف نشود.

۳. شمار policyها زیاد است (۱٬۷۸۲ مورد) و چندین policy روی یک جدول وجود دارد. کپی‌کردن صرفِ جدول‌ها یا policyها بدون وابستگی توابع `private.*`، نقش‌ها، grants و ترتیب ایجاد اشیا امن نیست.

۴. توابع حساس امنیتی از جمله `resolve_school_portal_login` و توابع مربوط به tenant، احراز هویت، عضویت مدرسه و کلاس آنلاین وجود دارند. بخشی از توابع با `SECURITY DEFINER` اجرا می‌شوند؛ در محیط آزمایشی باید تعریف کامل، `search_path`، مالکیت و EXECUTE grants آنها کنترل شود.

۵. triggerها به توابعی در schemaهای `public` و `private` وابسته‌اند. bootstrap باید توابع و وابستگی‌ها را پیش از فعال‌سازی triggerها ایجاد کند.

## نتیجهٔ تطبیق migrationها

مخزن در ممیزی قبلی ۷۵ فایل migration داشت، درحالی‌که پایگاه اصلی ۲۶۰ migration ثبت‌شده دارد. بنابراین:
- اجرای مستقیم تمام فایل‌های فعلی مخزن روی پروژهٔ خالی قابل‌اعتماد نیست.
- تاریخچهٔ migration پایگاه اصلی را نباید با اجرای دوبارهٔ فایل‌ها بازسازی کرد.
- لازم است برای هر version ثبت‌شده، فایل متناظر در مخزن پیدا شود؛ موارد فاقد فایل، فایل‌های دارای نام متفاوت و تغییرات دستی/پیش‌فرضی باید جداگانه مشخص شوند.
- اختلاف ۲۶۰ و ۷۵ به‌تنهایی ثابت نمی‌کند دقیقاً ۱۸۵ فایل گم شده است؛ تطبیق باید بر اساس version و محتوای واقعی انجام شود.

## طرح پیشنهادی ساخت محیط آزمایشی

### مرحلهٔ ۱ — تثبیت baseline، بدون انتقال داده
- دریافت schema-only dump از منبع، در فضای خصوصی و موقتِ مجاز؛ بدون داده، بدون Auth users و بدون فایل‌های Storage.
- بررسی dump برای secret، آدرس‌های production، شناسه‌های واقعی، extensionهای مدیریت‌شده و هر وابستگی محیطی.
- تهیهٔ فهرست مستقل از schemaها، جدول‌ها، constraintها، indexها، توابع، triggerها، policyها، grants، sequenceها و extensionها.
- بررسی وابستگی‌های Supabase-managed مثل `auth` و `storage` جداگانه؛ آنها نباید کورکورانه از پروژهٔ اصلی کپی شوند.

### مرحلهٔ ۲ — تطبیق با مخزن
- استخراج فهرست کامل ۲۶۰ migration از پایگاه اصلی.
- استخراج فهرست کامل فایل‌های migration از شاخهٔ مورد بررسی.
- تطبیق دقیق version به version و ثبت وضعیت هر مورد: موجود و منطبق، موجود با نام متفاوت، فاقد فایل، یا تغییر خارج از migration.
- بررسی migrationهای حساس ورود و tenant به‌صورت جداگانه، به‌ویژه `resolve_school_portal_login` و RPCهای وابسته.

### مرحلهٔ ۳ — ساخت baseline مخصوص staging
- ساخت یک baseline مستقل و نسخه‌گذاری‌شده برای پروژهٔ آزمایشی؛ نه اجرای کورکورانهٔ ۷۵ فایل و نه ادعای اینکه baseline همان migrationهای تاریخی است.
- استفاده از شناسه‌ها و داده‌های کاملاً ساختگی فقط در seed آزمایشی.
- حفظ یک منبع Auth واحد در staging؛ عدم کپی کاربران یا رمزهای واقعی.
- حذف هر مقصد production از تنظیمات staging و جلوگیری از امکان اتصال تصادفی به پروژهٔ اصلی.

### مرحلهٔ ۴ — اعتبارسنجی پیش از هر استفاده
- اعمال baseline فقط روی staging پس از بازبینی مستقل.
- مقایسهٔ catalog نهایی staging با فهرست مورد انتظار.
- آزمون RLS و جداسازی tenant با دو مدرسهٔ ساختگی.
- آزمون ورود، نقش‌ها، عضویت، اشتراک فعال، کلاس و مسیرهای خطا با حساب‌های ساختگی.
- آزمون سه پردازشگر ورود در برابر یک Supabase Auth مشترک؛ اندازه‌گیری p50/p95/p99 و رفتار failover.
- هیچ مسیری نباید اطلاعات نقش، مدرسه، کلاس یا گروه را از ورودی مرورگر معتبر فرض کند.

## مواردی که هنوز برای صدور مجوز bootstrap لازم‌اند

- تطبیق کامل ۲۶۰ version با فایل‌های واقعی مخزن.
- دریافت و بازبینی schema-only dump در محیط امن.
- تعیین extensionها و اشیای Supabase-managed که staging خودش باید بسازد.
- بررسی کامل مالکیت، grants و `search_path` توابع SECURITY DEFINER.
- تأیید اینکه هیچ secret یا نشانی production در baseline باقی نمانده است.

## تصمیم فعلی

**توقف پیش از هر نوشتن به پایگاه آزمایشی.** شواهد فعلی برای طراحی مسیر امن کافی است، اما برای ساخت و اعمال baseline واقعی کافی نیست. اقدام بعدی باید تطبیق کامل migrationها و تهیهٔ schema-only baseline قابل بازبینی باشد. پایگاه اصلی، محیط آزمایشی و شاخهٔ اصلی تا آن زمان بدون تغییر می‌مانند.


## تفاوت schemaها و extensionها بین دو پروژه

فرادادهٔ schemaها و extensionها نیز به‌صورت read-only مقایسه شد:

- schemaهای منبع شامل `private`، `cron` و `net` هستند؛ این سه schema در staging فعلی دیده نشدند.
- extensionهای منبع: `pg_cron`، `pg_net`، `pg_stat_statements`، `pgcrypto`، `plpgsql`، `supabase_vault` و `uuid-ossp`.
- extensionهای staging فعلی: `pg_stat_statements`، `pgcrypto`، `plpgsql`، `supabase_vault` و `uuid-ossp`.
- بنابراین `pg_cron` و `pg_net` در staging فعلاً موجود نیستند. پیش از ساخت baseline باید مشخص شود کدام jobها و فراخوانی‌های شبکه‌ای به آنها وابسته‌اند؛ نصب یا فعال‌سازی آنها بدون بررسی نیاز، دسترسی و محدودیت‌های پلن انجام نمی‌شود.
- schemaهای مدیریت‌شدهٔ `auth`، `storage`، `realtime`، `vault` و نقش‌های استاندارد Supabase در هر دو پروژه وجود دارند. اینها باید با سازوکار خود Supabase مدیریت شوند و نباید از dump عمومی منبع جایگزین شوند.

## تکمیل بررسی تاریخچه

- تعداد migrationهای منبع: ۲۶۰.
- تعداد versionهای یکتا: ۲۶۰؛ version تکراری مشاهده نشد.
- دو مقدار name تکراری هستند، اما versionهای آنها یکتا هستند. بنابراین تطبیق باید کلید اصلی version را مبنا قرار دهد، نه فقط name.


## تطبیق دقیق نسخه‌های migration (استخراج مستقیم از دو منبع)

مبنای تطبیق:
- سمت پایگاه: فهرست migrationهای ثبت‌شده در `supabase_migrations.schema_migrations` از طریق ابزار metadata پروژه.
- سمت مخزن: نام فایل‌های `supabase/migrations/*.sql` در شاخهٔ `feat/three-group-classroom-provider-routing`.
- کلید مقایسه: فقط version عددی ابتدای نام فایل؛ نام migration به‌تنهایی کلید محسوب نشده است.

نتیجهٔ دقیق:

| وضعیت | تعداد |
|---|---:|
| فایل migration در شاخه | 75 |
| نسخهٔ migration ثبت‌شده در پایگاه | 260 |
| نسخهٔ دقیقاً مشترک | 10 |
| نسخهٔ ثبت‌شده در پایگاه بدون فایل متناظر با همان version | 250 |
| فایل موجود در مخزن که version آن در تاریخچهٔ پایگاه ثبت نشده | 65 |

**تفسیر مهم:** «بدون فایل متناظر با همان version» به معنی اثبات نبودن منطق آن migration در schema فعلی نیست؛ ممکن است منطق آن در migration دیگری با timestamp متفاوت یا در baseline تاریخی ایجاد شده باشد. بدون SQL تاریخی یا مقایسهٔ محتوای DDL نمی‌توان هم‌ارزی معنایی را اثبات کرد. به همین دلیل این گزارش هیچ‌یک از ۲۵۰ مورد را به‌عنوان migration قطعاً گم‌شده اعلام نمی‌کند.

### ۱۰ نسخهٔ دقیقاً مشترک

- `20261105060425` — پایگاه: `restrict_discipline_score_data_api`; فایل: `20261105060425_restrict_discipline_score_data_api.sql`
- `20261106181016` — پایگاه: `tighten_account_settings_rls_and_guest_rpc_20261106`; فایل: `20261106181016_tighten_account_settings_rls_and_guest_rpc_20261106.sql`
- `20261106181119` — پایگاه: `set_safe_search_path_on_manager_class_trigger_20261106`; فایل: `20261106181119_set_safe_search_path_on_manager_class_trigger_20261106.sql`
- `20261106181320` — پایگاه: `restrict_school_bulletin_tables_to_edge_service_role_20261106`; فایل: `20261106181320_restrict_school_bulletin_tables_to_edge_service_role_20261106.sql`
- `20261106181341` — پایگاه: `pin_empty_search_path_on_classroom_rpcs_20261106`; فایل: `20261106181341_pin_empty_search_path_on_classroom_rpcs_20261106.sql`
- `20261106182233` — پایگاه: `pin_search_path_on_reviewed_security_definer_functions_20261106`; فایل: `20261106182233_pin_search_path_on_reviewed_security_definer_functions_20261106.sql`
- `20261106193946` — پایگاه: `scope_student_roster_read_to_teacher_schedule_20261106`; فایل: `20261106193946_scope_student_roster_read_to_teacher_schedule_20261106.sql`
- `20261112081242` — پایگاه: `revoke_legacy_classroom_student_rpcs`; فایل: `20261112081242_revoke_legacy_classroom_student_rpcs.sql`
- `20261206032813` — پایگاه: `add_one_time_password_recovery`; فایل: `20261206032813_add_one_time_password_recovery.sql`
- `20261206033656` — پایگاه: `cleanup_unused_password_recovery_objects`; فایل: `20261206033656_cleanup_unused_password_recovery_objects.sql`

### ۶۵ فایل موجود در مخزن که version آنها در تاریخچهٔ پایگاه دیده نشد

- `20261029093000` — `20261029093000_user_profile_fields.sql`
- `20261030070000` — `20261030070000_school_bulletin_private_attachments.sql`
- `20261030100000` — `20261030100000_school_settings_and_server_registry.sql`
- `20261030113000` — `20261030113000_parent_association_requests.sql`
- `20261030140000` — `20261030140000_family_invitation_manager_approval.sql`
- `20261030143000` — `20261030143000_family_invitation_schoolwide_audience.sql`
- `20261030150000` — `20261030150000_family_invitation_batch_approval.sql`
- `20261030160000` — `20261030160000_independent_assessment_builder.sql`
- `20261031150000` — `20261031150000_backfill_school_memberships_for_existing_accounts.sql`
- `20261031180000` — `20261031180000_commercial_platform_management.sql`
- `20261031190000` — `20261031190000_school_manager_invitation.sql`
- `20261031210000` — `20261031210000_restrict_sensitive_public_rpcs.sql`
- `20261105090000` — `20261105090000_praise_discipline_score_proposals.sql`
- `20261105093000` — `20261105093000_discipline_record_sequence_audit.sql`
- `20261105094500` — `20261105094500_discipline_proposal_actor.sql`
- `20261105103000` — `20261105103000_apply_approved_discipline_score_adjustments.sql`
- `20261106182234` — `20261106182234_pin_search_path_on_teacher_exam_share_rpcs_20261106.sql`
- `20261106182310` — `20261106182310_remove_anon_public_table_access_and_unsafe_table_privileges_20261106.sql`
- `20261106182420` — `20261106182420_pin_search_path_on_remaining_service_and_trigger_definers_20261106.sql`
- `20261107021800` — `20261107021800_add_classroom_realtime_meeting_registry.sql`
- `20261107110000` — `20261107110000_parent_child_relationship_type.sql`
- `20261107133000` — `20261107133000_enforce_parent_first_login_password_change.sql`
- `20261107150000` — `20261107150000_atomic_finance_voucher_creation.sql`
- `20261108170000` — `20261108170000_classroom_exam_verification.sql`
- `20261108220000` — `20261108220000_classroom_verification_by_period.sql`
- `20261109000000` — `20261109000000_classroom_ad_hoc_meetings.sql`
- `20261113120000` — `20261113120000_exam_entry_cards.sql`
- `20261113150000` — `20261113150000_platform_classroom_control_and_demo_trials.sql`
- `20261113170000` — `20261113170000_allow_internal_manager_auth_identity.sql`
- `20261113190000` — `20261113190000_central_question_bank.sql`
- `20261113200000` — `20261113200000_school_learning_library.sql`
- `20261114080000` — `20261114080000_question_paper_approval_workflow.sql`
- `20261114090000` — `20261114090000_guarded_shahid_ghadir_manager_replacement.sql`
- `20261114120000` — `20261114120000_question_subject_grade_vaults.sql`
- `20261114181000` — `20261114181000_generalize_school_manager_replacement.sql`
- `20261115100000` — `20261115100000_remove_subscription_pricing_and_extend_demo_trial.sql`
- `20261115130000` — `20261115130000_classroom_single_use_guest_invites.sql`
- `20261117120000` — `20261117120000_school_purchase_invoices.sql`
- `20261117150000` — `20261117150000_school_cashbook.sql`
- `20261117170000` — `20261117170000_classroom_two_hosts_ten_guests.sql`
- `20261118100000` — `20261118100000_school_exam_planner.sql`
- `20261118110000` — `20261118110000_exam_seats_id_sequence.sql`
- `20261118130000` — `20261118130000_professional_school_report_cards.sql`
- `20261118143000` — `20261118143000_report_card_class_teacher_assignments.sql`
- `20261118160000` — `20261118160000_classroom_shared_guest_invites.sql`
- `20261119110000` — `20261119110000_school_planning_center.sql`
- `20261119190000` — `20261119190000_classroom_guest_invites_30_day_validity.sql`
- `20261125070000` — `20261125070000_add_semantic_registration_deduplication.sql`
- `20261126120000` — `20261126120000_school_bulletin_audience_roles.sql`
- `20261126190000` — `20261126190000_fix_platform_manager_school_tenant_assignment.sql`
- `20261126210000` — `20261126210000_per_school_online_class_control.sql`
- `20261128060000` — `20261128060000_fix_platform_manager_tenant_assignment.sql`
- `20261128193000` — `20261128193000_student_photo_vault_and_exam_card_status.sql`
- `20261130120000` — `20261130120000_classroom_guest_reconnect_sessions.sql`
- `20261204100000` — `20261204100000_manager_release_student_exam_cards.sql`
- `20261205060000` — `20261205060000_classroom_board_file_storage.sql`
- `20261206022432` — `20261206022432_password_recovery_one_time_registry.sql`
- `20261206070000` — `20261206070000_classroom_attendance.sql`
- `20261207143000` — `20261207143000_classroom_roster_and_file_types.sql`
- `20261207170000` — `20261207170000_classroom_file_sharing.sql`
- `20261207190000` — `20261207190000_classroom_attendance_activity_reports.sql`
- `20261210130000` — `20261210130000_classroom_microphone_permission_leases.sql`
- `20261211070000` — `20261211070000_preserve_manual_daily_classroom_activation.sql`
- `20261212100000` — `20261212100000_aggregate_school_portal_login_lookups.sql`
- `20261213100000` — `20261213100000_classroom_group_data_scoping.sql`

### ۲۵۰ نسخهٔ ثبت‌شده در پایگاه که فایل هم‌نسخه در مخزن ندارند

- `20260913030703` — `final_panel_permissions_payments_online_classes`
- `20260913034640` — `mobile_exam_engine_and_security`
- `20260913034854` — `secure_mobile_exam_rpc_ownership`
- `20260913034936` — `secure_mobile_exam_rls`
- `20260913035107` — `normalize_exam_answer_scoring`
- `20260913035836` — `standard_online_exam_and_sharing`
- `20260913035901` — `exam_auto_grading_and_secure_question_delivery`
- `20260913040229` — `shared_exam_attempt_flow`
- `20260913040833` — `teacher_exam_sharing_and_standard_questions`
- `20260913041026` — `standard_exam_question_output`
- `20260913051225` — `finalize_mobile_exam_security_and_grading_v2`
- `20260913051327` — `finalize_mobile_operations_backend`
- `20260913051352` — `secure_payment_and_online_class_operations`
- `20260913051405` — `secure_payment_attempt_history`
- `20260913051426` — `preserve_exam_question_randomization`
- `20260913051538` — `secure_regular_exam_start`
- `20260913051630` — `secure_school_messages`
- `20260913051807` — `lock_down_rpc_execute_privileges`
- `20260913051852` — `tighten_text_answer_grading`
- `20260913051901` — `harden_token_hash_search_path`
- `20260913052735` — `finalize_standard_exam_option_shuffle`
- `20260913052744` — `restore_exam_share_rpc_access`
- `20260913052807` — `restore_operational_rpc_permissions`
- `20260913061558` — `secure_frahoosh_auth_lookup_and_account_settings`
- `20260918030311` — `complete_panel_rls_and_user_links_v2`
- `20260918034208` — `complete_missing_operational_subpanel_tables`
- `20260918034309` — `secure_new_operational_subpanel_tables`
- `20261001174347` — `sync_existing_auth_users_to_account_settings`
- `20261001174425` — `link_current_auth_users_by_national_code`
- `20261001193233` — `normalize_role_identity_and_core_connections`
- `20261001193359` — `complete_domain_relationship_visibility`
- `20261002022338` — `finalize_operational_workflows_and_assignment_limits`
- `20261002022509` — `connect_real_school_relationships_and_message_receipts`
- `20261002022635` — `schedule_assignment_expiry_cleanup`
- `20261002022712` — `enable_consumer_workflow_crud_rls`
- `20261002022845` — `create_private_assignment_storage`
- `20261002022941` — `restrict_module_activation_to_management_and_deputies`
- `20261002072845` — `20261002010000_atomic_online_class_creation`
- `20261002073101` — `20261002010000_unify_school_relationship_integrity`
- `20261002073127` — `20261002053000_complete_missing_workflow_tables`
- `20261002073135` — `20261002054500_harden_auth_sync_function_privileges`
- `20261002073435` — `20261002080000_harden_consumer_rpc_authorization`
- `20261002074033` — `20261002081000_harden_parent_relationship_workflows`
- `20261002074052` — `20261002081100_tighten_parent_children_read`
- `20261002075320` — `20261002091000_tighten_message_read_visibility`
- `20261002075747` — `20261002092000_complete_module_field_contract`
- `20261002075833` — `20261002093000_complete_consumer_read_workflows`
- `20261002080012` — `20261002094000_add_real_smart_class_preview_workflow`
- `20261002080246` — `20261002095000_declare_teacher_exam_share_owner_column`
- `20261002081336` — `20261002100000_normalize_all_demo_people_links`
- `20261002081347` — `20261002095000_declare_teacher_exam_share_owner_column`
- `20261002082323` — `20261002103000_manager_full_crud_for_all_canonical_modules`
- `20261002082333` — `20261002103100_complete_exam_crud_paths`
- `20261002092843` — `20261002090000_remove_confirmed_legacy_tables_and_normalize_people`
- `20261002093204` — `20261002110000_fix_school_message_sender_type`
- `20261002093210` — `20261002110500_harden_legacy_role_policies_and_indexes`
- `20261002133907` — `harden_auth_email_lookup_20261002`
- `20261002133918` — `restore_national_code_login_lookup_20261002`
- `20261002133922` — `harden_online_class_creation_20261002`
- `20261002133939` — `20261002113000_harden_auth_email_lookup`
- `20261002133943` — `20261002134000_restore_national_code_login_lookup`
- `20261002133949` — `20261002145000_harden_online_class_creation`
- `20261002134051` — `online_class_fast_student_binding_20261002`
- `20261002151802` — `online_class_teacher_grade_class_contract_20261002`
- `20261002151831` — `final_teacher_student_class_exam_integrity_20261002`
- `20261002172004` — `harden_operational_rpc_execution_20261002`
- `20261002193037` — `online_attendance_three_checkpoints`
- `20261004155500` — `20261004190000_finalize_online_class_role_access`
- `20261004155539` — `20261004193000_remove_legacy_staff_wildcard_access`
- `20261004155951` — `20261004194500_harden_meeting_identity_policies`
- `20261004160020` — `20261004195000_align_parent_meeting_request_username`
- `20261004160129` — `20261004195500_fix_parent_meeting_insert_auth_link`
- `20261004160133` — `tighten_school_relationship_and_meeting_access`
- `20261004160222` — `20261004200000_create_meeting_request_rpc`
- `20261004160257` — `20261004200500_harden_parent_meeting_rls_initplan`
- `20261004160401` — `20261004201500_meeting_request_crud_rpc`
- `20261004160421` — `20261004202000_meeting_identity_rls_helper`
- `20261004160718` — `restore_teacher_own_profile_read`
- `20261004162603` — `online_class_smart_classroom_storage_and_quiz_access`
- `20261004162745` — `backfill_existing_online_classes_as_smart_classrooms`
- `20261005043540` — `make_online_class_creation_atomic`
- `20261005193200` — `school_accounting_attachments_and_year_end`
- `20261006021841` — `20261006060000_final_operational_workflows`
- `20261006041754` — `online_exam_persistence_and_results_20261006`
- `20261006052014` — `20261006090000_operational_required_defaults`
- `20261006055144` — `staff_panel_rls_alignment`
- `20261006055311` — `enable_operational_consumer_modules`
- `20261006094617` — `final_backend_hardening_20261006`
- `20261006162627` — `add_student_birth_certificate_number`
- `20261006164943` — `allow_executive_read_school_profile`
- `20261006204940` — `complete_school_management_modules`
- `20261007020715` — `operational_modules_v3`
- `20261007020914` — `teacher_grade_subject_scope`
- `20261007060749` — `fix_mobile_followup_role_access`
- `20261007085848` — `module_activation_request_workflow`
- `20261007085859` — `module_activation_request_rls_hardening`
- `20261007115757` — `20261007150000_harden_discipline_approval_and_followup_role_access`
- `20261007120302` — `fix_attendance_submission_status_workflow`
- `20261007120347` — `add_module_activation_request_rpc`
- `20261007120446` — `allow_consumers_to_read_active_module_status`
- `20261007121845` — `harden_mobile_operational_role_workflows_20261007`
- `20261007123337` — `harden_submission_and_registration_uniqueness_20261007`
- `20261008020634` — `revoke_obsolete_public_trigger_execute`
- `20261008020725` — `revoke_public_certificate_trigger_execute`
- `20261008031045` — `canonical_weekly_schedule_entries_rbac`
- `20261008054710` — `standalone_online_class_access_and_attendance`
- `20261008054725` — `harden_online_class_signal_privacy`
- `20261008134332` — `extend_online_class_signal_types`
- `20261008135915` — `online_class_schedule_automation`
- `20261008140107` — `close_online_class_sessions_automatically`
- `20261008142550` — `guest_online_classrooms`
- `20261010015046` — `online_class_auto_attendance_checkpoints_20261010`
- `20261010023356` — `set_online_class_duration_default_50`
- `20261010160623` — `online_class_schedule_role_permissions`
- `20261011030018` — `fix_guest_online_members_rls_recursion`
- `20261011155842` — `online_class_timer_duration`
- `20261011155847` — `manager_only_online_class_duration`
- `20261011162412` — `teacher_owned_online_class_sessions`
- `20261011172347` — `publish_classroom_quizzes`
- `20261012041058` — `online_class_guest_invite_active_session_fix`
- `20261012041121` — `online_class_guest_join_returns_active_session`
- `20261012075740` — `require_teacher_before_guest_join`
- `20261012081556` — `require_teacher_room_join_before_guest_access`
- `20261012094008` — `allow_manager_guest_invite_before_teacher_entry`
- `20261013081608` — `weekly_schedule_six_daily_periods`
- `20261013084959` — `link_weekly_schedule_to_online_classes`
- `20261013092628` — `classroom_quiz_class_membership`
- `20261013092927` — `classroom_quiz_roster_matching`
- `20261013100918` — `student_class_schedule_public_rpc`
- `20261013101100` — `align_guest_join_active_session_check`
- `20261014021347` — `allow_guest_members_read_class_sessions`
- `20261014070956` — `weekly_schedule_bell_time_automation`
- `20261014072158` — `weekly_schedule_runtime_times_and_session_close`
- `20261015022132` — `weekly_schedule_day_controls_and_teacher_first`
- `20261015025729` — `school_subscription_multitenant_foundation`
- `20261015025936` — `school_subscription_auth_bootstrap_hardening`
- `20261015030507` — `school_subscription_rpc_tenant_guards`
- `20261015030529` — `school_subscription_class_creation_guard`
- `20261015030652` — `school_subscription_remaining_rpc_guards`
- `20261015030730` — `school_subscription_shared_exam_guest_guards`
- `20261015030812` — `school_subscription_account_identity_hardening`
- `20261015031407` — `school_subscription_expiry_write_lock`
- `20261015031514` — `school_subscription_auth_link_sync_fix`
- `20261015031839` — `school_subscription_capacity_ranges`
- `20261015031921` — `school_subscription_capacity_trigger_order`
- `20261015032001` — `school_subscription_price_required`
- `20261015040822` — `harden_school_tenant_boundaries_20261015`
- `20261015040928` — `enforce_subscription_window_for_tenant_reads_20261015`
- `20261015080651` — `platform_admin_subscription_console`
- `20261015080825` — `platform_admin_school_owner_transfer_guard`
- `20261015161405` — `online_class_roster_import_and_verification`
- `20261015161506` — `verify_student_roster_before_schedule`
- `20261015161609` — `guard_legacy_student_entry_by_roster`
- `20261015161742` — `enforce_teacher_owned_active_bell`
- `20261016063330` — `manager_only_student_crud`
- `20261016115434` — `fix_tenant_scope_class_and_teacher_admin_access`
- `20261016122133` — `fix_online_class_teachers_tenant_scope_admin_access`
- `20261016161446` — `online_class_schedule_linking`
- `20261016161704` — `online_class_public_schedule`
- `20261016164615` — `manager_daily_schedule_activation`
- `20261016195653` — `grant_private_schema_usage_to_service_role`
- `20261016200023` — `grant_platform_admin_check_to_service_role`
- `20261017013738` — `fix_tenant_trigger_admin_function_permission`
- `20261017014116` — `fix_default_school_for_teacher_profile_inserts`
- `20261017032951` — `allow_teachers_read_schedule_by_account_username`
- `20261017033356` — `fix_teacher_class_visibility_by_login`
- `20261027162109` — `classroom_realtime_room_authorization`
- `20261028083446` — `fix_classroom_realtime_authorization`
- `20261028143959` — `create_approved_portal_messaging`
- `20261029055239` — `add_weekday_to_online_classes`
- `20261029102352` — `add_staff_father_name_for_user_profiles`
- `20261029102359` — `add_teacher_religion_sect_for_user_profiles`
- `20261029111301` — `complete_double_entry_school_finance_core`
- `20261029111309` — `add_balanced_voucher_posting_rpc`
- `20261029111514` — `enforce_finance_voucher_tenant_consistency`
- `20261029111850` — `restrict_finance_attachments_to_authorized_school_accounting`
- `20261029112043` — `add_finance_audit_and_lock_posted_vouchers`
- `20261029112052` — `tighten_finance_posted_voucher_immutability`
- `20261029112136` — `add_controlled_finance_year_close_report`
- `20261029112144` — `correct_finance_year_close_voucher_count`
- `20261029112211` — `secure_finance_year_close_report_rpc`
- `20261029112336` — `harden_finance_rpc_role_authorization`
- `20261029191303` — `counseling_guidance_score_fields`
- `20261029191308` — `counseling_first_visit_fields`
- `20261029203950` — `add_weekday_to_online_classes`
- `20261029204626` — `ensure_parent_child_links`
- `20261029211718` — `parent_meeting_workflow_fields`
- `20261030032037` — `school_bulletin_boards_and_reads`
- `20261030063907` — `parent_chat_and_family_education_invites`
- `20261030081728` — `school_bulletin_private_attachments`
- `20261030091149` — `school_settings_and_server_registry`
- `20261030100028` — `parent_association_requests`
- `20261030111041` — `family_invitation_manager_approval`
- `20261030111533` — `family_invitation_schoolwide_audience`
- `20261030111708` — `family_invitation_batch_approval`
- `20261030123236` — `independent_assessment_builder`
- `20261031022207` — `backfill_school_memberships_for_existing_accounts`
- `20261031071653` — `create_app_release_history`
- `20261031152619` — `commercial_platform_management`
- `20261031152628` — `school_manager_invitation`
- `20261031152636` — `restrict_sensitive_public_rpcs`
- `20261101143926` — `platform_school_name_drafts`
- `20261105030518` — `praise_discipline_score_proposals`
- `20261106182308` — `pin_search_path_on_teacher_exam_share_rpcs_20261106`
- `20261106182517` — `remove_anon_public_table_access_and_unsafe_table_privileges_20261106`
- `20261106182706` — `pin_search_path_on_remaining_service_and_trigger_definers_20261106`
- `20261107021839` — `add_classroom_realtime_meeting_registry_20261107`
- `20261107094211` — `enforce_parent_first_login_password_change`
- `20261107122600` — `atomic_finance_voucher_creation`
- `20261108174537` — `classroom_exam_verification_20261108`
- `20261108183236` — `classroom_verification_by_period`
- `20261108192006` — `classroom_ad_hoc_meetings`
- `20261113025631` — `exam_entry_cards`
- `20261113142132` — `platform_classroom_control_and_demo_trials`
- `20261113153647` — `allow_internal_manager_auth_identity`
- `20261113182640` — `20261113200000_school_learning_library`
- `20261113193337` — `central_question_bank`
- `20261114042536` — `question_paper_approval_workflow`
- `20261114054138` — `question_subject_grade_vaults`
- `20261114183344` — `guarded_shahid_ghadir_manager_replacement`
- `20261114190128` — `generalize_school_manager_replacement`
- `20261114193545` — `switch_to_free_one_month_demo`
- `20261115020115` — `remove_subscription_pricing_and_extend_demo_trial`
- `20261115181440` — `classroom_single_use_guest_invites_20261115`
- `20261117032430` — `school_purchase_invoices`
- `20261117034904` — `school_cashbook`
- `20261117053125` — `school_exam_planner`
- `20261117071539` — `exam_seats_identity_safe_sequence`
- `20261117125652` — `classroom_two_hosts_ten_guests`
- `20261117142924` — `professional_school_report_cards`
- `20261117145830` — `report_card_class_teacher_assignments`
- `20261118022601` — `classroom_personal_access_allowlist`
- `20261118174017` — `classroom_shared_guest_invites_20261118`
- `20261119033323` — `school_planning_center`
- `20261119183157` — `classroom_guest_invites_30_day_validity`
- `20261125043154` — `add_semantic_registration_deduplication`
- `20261126045215` — `school_bulletin_audience_roles`
- `20261127015542` — `per_school_online_class_control`
- `20261128044257` — `fix_platform_manager_tenant_assignment`
- `20261128184904` — `student_photo_vault_and_exam_card_status`
- `20261130031834` — `classroom_guest_reconnect_sessions`
- `20261204203514` — `manager_release_student_exam_cards`
- `20261205022858` — `classroom_board_file_storage`
- `20261206022431` — `classroom_attendance_history_restrict`
- `20261206033042` — `password_recovery_one_time_registry`
- `20261207180426` — `classroom_roster_and_file_types`
- `20261207191704` — `classroom_attendance_activity_reports`
- `20261210134051` — `20261210130000_classroom_microphone_permission_leases`
- `20261211061707` — `preserve_manual_daily_classroom_activation`
- `20261212075005` — `aggregate_school_portal_login_lookups`

## ارزیابی نهایی امکان ساخت baseline

خروجی `generate_typescript_types` ساختار تایپ‌شدهٔ public را نشان می‌دهد، اما جایگزین schema dump نیست: تعریف کامل policyها، grants، مالکیت اشیا، triggerها، توابع، extension setup و جزئیات Storage را به‌طور کامل و قابل‌بازیابی فراهم نمی‌کند.

به همین دلیل از این خروجی برای تولید migration اجرایی استفاده نشد. ساخت ۲۱۳ جدول صرفاً از روی TypeScript types، بدون RLS و function/trigger definitions، یک staging ظاهراً آماده اما ناامن می‌سازد.

**وضعیت bootstrap: مسدود تا دریافت baseline ساختاری قابل اعتماد.** در این مرحله اقدام امن، تکمیل ممیزی و تهیهٔ طرح baseline است؛ نه اعمال DDL حدسی روی staging.


## اعتبارسنجی مخزن پس از تکمیل ممیزی

Commit نهایی مستندات ممیزی: `465e48bf2893469f41e4755f0d313e70984b9c0e`.

در اجرای GitHub Actions مرتبط با همین commit، هر هفت workflow زیر با موفقیت پایان یافتند:
- Validate personalized exam papers
- Validate classroom prototype
- Validate Portal, Parent Panel, Settings, Reports, and Commercial Platform
- Validate Realtime SFU prototype
- Validate LiveKit classroom integration
- Validate classroom provider routing
- Deploy Frahoosh shared classroom board Worker — فقط مرحلهٔ validation موفق شد و job انتشار `skipped` بود.

این نتایج فقط اعتبارسنجی کد و پیکربندی داخل CI را تأیید می‌کنند؛ به معنی اجرای migration روی Supabase یا آزمون واقعی با حساب‌های staging نیستند.


## تطبیق تکمیلی بر اساس نام نرمال‌شده (heuristic، نه اثبات هم‌ارزی SQL)

چون بسیاری از فایل‌ها timestamp متفاوتی از تاریخچهٔ پایگاه دارند، یک تطبیق دوم بر اساس نام موضوعی انجام شد: حذف timestampهای ابتدای نام و تاریخ‌های درج‌شده در slug، سپس مقایسهٔ دقیق نام باقی‌مانده.

نتیجه:
- از ۶۵ فایل خارج از تاریخچهٔ دقیق، **۵۵ فایل** نام موضوعی متناظر با یک migration ثبت‌شده در پایگاه دارند؛ version آنها متفاوت است.
- **۱۰ فایل** نه version مشترک دارند و نه نام موضوعی دقیقاً متناظر.
- از ۲۵۰ نسخهٔ پایگاه بدون فایل هم‌version، **۱۹۵ مورد** پس از نرمال‌سازی هم نام موضوعی متناظر در مخزن ندارند.
- **۵۵ مورد** از آن ۲۵۰ مورد، نام موضوعی متناظر با یکی از فایل‌های مخزن دارند؛ اینها همان تغییر timestamp/version هستند.

این تطبیق فقط شباهت نام را نشان می‌دهد و **به هیچ‌وجه ثابت نمی‌کند محتوای SQL دو migration یکسان است**. برای تأیید هم‌ارزی باید محتوای SQL تاریخی و فایل فعلی با هم مقایسه شوند.

### ۵۵ مورد با نام موضوعی متناظر ولی version متفاوت

- فایل `20261030070000_school_bulletin_private_attachments.sql` ↔ تاریخچهٔ پایگاه `20261030081728` / `school_bulletin_private_attachments`
- فایل `20261030100000_school_settings_and_server_registry.sql` ↔ تاریخچهٔ پایگاه `20261030091149` / `school_settings_and_server_registry`
- فایل `20261030113000_parent_association_requests.sql` ↔ تاریخچهٔ پایگاه `20261030100028` / `parent_association_requests`
- فایل `20261030140000_family_invitation_manager_approval.sql` ↔ تاریخچهٔ پایگاه `20261030111041` / `family_invitation_manager_approval`
- فایل `20261030143000_family_invitation_schoolwide_audience.sql` ↔ تاریخچهٔ پایگاه `20261030111533` / `family_invitation_schoolwide_audience`
- فایل `20261030150000_family_invitation_batch_approval.sql` ↔ تاریخچهٔ پایگاه `20261030111708` / `family_invitation_batch_approval`
- فایل `20261030160000_independent_assessment_builder.sql` ↔ تاریخچهٔ پایگاه `20261030123236` / `independent_assessment_builder`
- فایل `20261031150000_backfill_school_memberships_for_existing_accounts.sql` ↔ تاریخچهٔ پایگاه `20261031022207` / `backfill_school_memberships_for_existing_accounts`
- فایل `20261031180000_commercial_platform_management.sql` ↔ تاریخچهٔ پایگاه `20261031152619` / `commercial_platform_management`
- فایل `20261031190000_school_manager_invitation.sql` ↔ تاریخچهٔ پایگاه `20261031152628` / `school_manager_invitation`
- فایل `20261031210000_restrict_sensitive_public_rpcs.sql` ↔ تاریخچهٔ پایگاه `20261031152636` / `restrict_sensitive_public_rpcs`
- فایل `20261105090000_praise_discipline_score_proposals.sql` ↔ تاریخچهٔ پایگاه `20261105030518` / `praise_discipline_score_proposals`
- فایل `20261106182234_pin_search_path_on_teacher_exam_share_rpcs_20261106.sql` ↔ تاریخچهٔ پایگاه `20261106182308` / `pin_search_path_on_teacher_exam_share_rpcs_20261106`
- فایل `20261106182310_remove_anon_public_table_access_and_unsafe_table_privileges_20261106.sql` ↔ تاریخچهٔ پایگاه `20261106182517` / `remove_anon_public_table_access_and_unsafe_table_privileges_20261106`
- فایل `20261106182420_pin_search_path_on_remaining_service_and_trigger_definers_20261106.sql` ↔ تاریخچهٔ پایگاه `20261106182706` / `pin_search_path_on_remaining_service_and_trigger_definers_20261106`
- فایل `20261107021800_add_classroom_realtime_meeting_registry.sql` ↔ تاریخچهٔ پایگاه `20261107021839` / `add_classroom_realtime_meeting_registry_20261107`
- فایل `20261107133000_enforce_parent_first_login_password_change.sql` ↔ تاریخچهٔ پایگاه `20261107094211` / `enforce_parent_first_login_password_change`
- فایل `20261107150000_atomic_finance_voucher_creation.sql` ↔ تاریخچهٔ پایگاه `20261107122600` / `atomic_finance_voucher_creation`
- فایل `20261108170000_classroom_exam_verification.sql` ↔ تاریخچهٔ پایگاه `20261108174537` / `classroom_exam_verification_20261108`
- فایل `20261108220000_classroom_verification_by_period.sql` ↔ تاریخچهٔ پایگاه `20261108183236` / `classroom_verification_by_period`
- فایل `20261109000000_classroom_ad_hoc_meetings.sql` ↔ تاریخچهٔ پایگاه `20261108192006` / `classroom_ad_hoc_meetings`
- فایل `20261113120000_exam_entry_cards.sql` ↔ تاریخچهٔ پایگاه `20261113025631` / `exam_entry_cards`
- فایل `20261113150000_platform_classroom_control_and_demo_trials.sql` ↔ تاریخچهٔ پایگاه `20261113142132` / `platform_classroom_control_and_demo_trials`
- فایل `20261113170000_allow_internal_manager_auth_identity.sql` ↔ تاریخچهٔ پایگاه `20261113153647` / `allow_internal_manager_auth_identity`
- فایل `20261113190000_central_question_bank.sql` ↔ تاریخچهٔ پایگاه `20261113193337` / `central_question_bank`
- فایل `20261113200000_school_learning_library.sql` ↔ تاریخچهٔ پایگاه `20261113182640` / `20261113200000_school_learning_library`
- فایل `20261114080000_question_paper_approval_workflow.sql` ↔ تاریخچهٔ پایگاه `20261114042536` / `question_paper_approval_workflow`
- فایل `20261114090000_guarded_shahid_ghadir_manager_replacement.sql` ↔ تاریخچهٔ پایگاه `20261114183344` / `guarded_shahid_ghadir_manager_replacement`
- فایل `20261114120000_question_subject_grade_vaults.sql` ↔ تاریخچهٔ پایگاه `20261114054138` / `question_subject_grade_vaults`
- فایل `20261114181000_generalize_school_manager_replacement.sql` ↔ تاریخچهٔ پایگاه `20261114190128` / `generalize_school_manager_replacement`
- فایل `20261115100000_remove_subscription_pricing_and_extend_demo_trial.sql` ↔ تاریخچهٔ پایگاه `20261115020115` / `remove_subscription_pricing_and_extend_demo_trial`
- فایل `20261115130000_classroom_single_use_guest_invites.sql` ↔ تاریخچهٔ پایگاه `20261115181440` / `classroom_single_use_guest_invites_20261115`
- فایل `20261117120000_school_purchase_invoices.sql` ↔ تاریخچهٔ پایگاه `20261117032430` / `school_purchase_invoices`
- فایل `20261117150000_school_cashbook.sql` ↔ تاریخچهٔ پایگاه `20261117034904` / `school_cashbook`
- فایل `20261117170000_classroom_two_hosts_ten_guests.sql` ↔ تاریخچهٔ پایگاه `20261117125652` / `classroom_two_hosts_ten_guests`
- فایل `20261118100000_school_exam_planner.sql` ↔ تاریخچهٔ پایگاه `20261117053125` / `school_exam_planner`
- فایل `20261118130000_professional_school_report_cards.sql` ↔ تاریخچهٔ پایگاه `20261117142924` / `professional_school_report_cards`
- فایل `20261118143000_report_card_class_teacher_assignments.sql` ↔ تاریخچهٔ پایگاه `20261117145830` / `report_card_class_teacher_assignments`
- فایل `20261118160000_classroom_shared_guest_invites.sql` ↔ تاریخچهٔ پایگاه `20261118174017` / `classroom_shared_guest_invites_20261118`
- فایل `20261119110000_school_planning_center.sql` ↔ تاریخچهٔ پایگاه `20261119033323` / `school_planning_center`
- فایل `20261119190000_classroom_guest_invites_30_day_validity.sql` ↔ تاریخچهٔ پایگاه `20261119183157` / `classroom_guest_invites_30_day_validity`
- فایل `20261125070000_add_semantic_registration_deduplication.sql` ↔ تاریخچهٔ پایگاه `20261125043154` / `add_semantic_registration_deduplication`
- فایل `20261126120000_school_bulletin_audience_roles.sql` ↔ تاریخچهٔ پایگاه `20261126045215` / `school_bulletin_audience_roles`
- فایل `20261126210000_per_school_online_class_control.sql` ↔ تاریخچهٔ پایگاه `20261127015542` / `per_school_online_class_control`
- فایل `20261128060000_fix_platform_manager_tenant_assignment.sql` ↔ تاریخچهٔ پایگاه `20261128044257` / `fix_platform_manager_tenant_assignment`
- فایل `20261128193000_student_photo_vault_and_exam_card_status.sql` ↔ تاریخچهٔ پایگاه `20261128184904` / `student_photo_vault_and_exam_card_status`
- فایل `20261130120000_classroom_guest_reconnect_sessions.sql` ↔ تاریخچهٔ پایگاه `20261130031834` / `classroom_guest_reconnect_sessions`
- فایل `20261204100000_manager_release_student_exam_cards.sql` ↔ تاریخچهٔ پایگاه `20261204203514` / `manager_release_student_exam_cards`
- فایل `20261205060000_classroom_board_file_storage.sql` ↔ تاریخچهٔ پایگاه `20261205022858` / `classroom_board_file_storage`
- فایل `20261206022432_password_recovery_one_time_registry.sql` ↔ تاریخچهٔ پایگاه `20261206033042` / `password_recovery_one_time_registry`
- فایل `20261207143000_classroom_roster_and_file_types.sql` ↔ تاریخچهٔ پایگاه `20261207180426` / `classroom_roster_and_file_types`
- فایل `20261207190000_classroom_attendance_activity_reports.sql` ↔ تاریخچهٔ پایگاه `20261207191704` / `classroom_attendance_activity_reports`
- فایل `20261210130000_classroom_microphone_permission_leases.sql` ↔ تاریخچهٔ پایگاه `20261210134051` / `20261210130000_classroom_microphone_permission_leases`
- فایل `20261211070000_preserve_manual_daily_classroom_activation.sql` ↔ تاریخچهٔ پایگاه `20261211061707` / `preserve_manual_daily_classroom_activation`
- فایل `20261212100000_aggregate_school_portal_login_lookups.sql` ↔ تاریخچهٔ پایگاه `20261212075005` / `aggregate_school_portal_login_lookups`

### ۱۰ فایل بدون version یا نام موضوعی متناظر در تاریخچهٔ پایگاه

- `20261029093000` — `20261029093000_user_profile_fields.sql`
- `20261105093000` — `20261105093000_discipline_record_sequence_audit.sql`
- `20261105094500` — `20261105094500_discipline_proposal_actor.sql`
- `20261105103000` — `20261105103000_apply_approved_discipline_score_adjustments.sql`
- `20261107110000` — `20261107110000_parent_child_relationship_type.sql`
- `20261118110000` — `20261118110000_exam_seats_id_sequence.sql`
- `20261126190000` — `20261126190000_fix_platform_manager_school_tenant_assignment.sql`
- `20261206070000` — `20261206070000_classroom_attendance.sql`
- `20261207170000` — `20261207170000_classroom_file_sharing.sql`
- `20261213100000` — `20261213100000_classroom_group_data_scoping.sql`

### نتیجهٔ این تطبیق

مسئله فقط «۲۵۰ فایل گم‌شده» نیست. تصویر دقیق‌تر این است که تاریخچهٔ فعلی پایگاه و تاریخچهٔ قابل‌بازتولید در GitHub از نظر timestamp و در ۱۹۵ نام موضوعی نیز از نظر پوشش متفاوت‌اند. بنابراین نمی‌توان صرفاً timestampهای فایل‌ها را به تاریخچهٔ پایگاه تغییر داد یا ۵۵ مورد را بدون بررسی SQL به‌عنوان migrationهای معادل پذیرفت.


## بررسی اثر ۹ فایل بدون تطبیق نام موضوعی

برای جلوگیری از نتیجه‌گیری اشتباه از روی نام‌ها، اشیای اصلی مورد انتظار در ۹ فایل قدیمیِ بدون تطبیق نام موضوعی با queryهای صرفاً کاتالوگی در پایگاه اصلی بررسی شدند. نتیجهٔ وجود اشیای اصلی:

| فایل مخزن | اثر اصلی بررسی‌شده | نتیجه در پایگاه اصلی |
|---|---|---|
| `20261029093000_user_profile_fields.sql` | ستون‌های father_name/religion/sect در teachers و father_name در staff | همه موجود |
| `20261105093000_discipline_record_sequence_audit.sql` | deleted_at و جدول discipline_record_audit | هر دو موجود |
| `20261105094500_discipline_proposal_actor.sql` | actor_username در discipline_score_proposals | موجود |
| `20261105103000_apply_approved_discipline_score_adjustments.sql` | student_grade_adjustments و approve_discipline_score_proposal | هر دو موجود |
| `20261107110000_parent_child_relationship_type.sql` | ستون و constraint نوع رابطه در parent_children | هر دو موجود |
| `20261118110000_exam_seats_id_sequence.sql` | identity و sequence وابستهٔ exam_seats.id | موجود |
| `20261126190000_fix_platform_manager_school_tenant_assignment.sql` | توابع private.frahoosh_set_tenant_school و frahoosh_platform_attach_school_manager | هر دو موجود |
| `20261206070000_classroom_attendance.sql` | جدول classroom_attendance و RLS | هر دو موجود؛ جدول در منبع ستون‌های اضافی last_seen_at و disconnect_reason نیز دارد |
| `20261207170000_classroom_file_sharing.sql` | bucket خصوصی classroom-board-files، سقف ۱۵ MiB و MIMEهای مورد انتظار | موجود و مطابق تنظیمات فایل |

این کنترل‌ها فقط وجود اشیای اصلی را تأیید می‌کنند؛ تمام indexها، grants، policyها، بدنهٔ تابع‌ها یا اثر دقیق هر migration را اثبات نمی‌کنند.

فایل دهمِ بدون تطبیق نام موضوعی، `20261213100000_classroom_group_data_scoping.sql`، migration جدید همین شاخه است و انتظار می‌رود هنوز در منبع production ثبت نشده باشد.

## تأیید عدم اعمال migration گروه‌بندی در پایگاه اصلی

در query کاتالوگ منبع:
- جدول `classroom_attendance` وجود دارد اما ستون `classroom_group_id` هنوز وجود ندارد.
- جدول `classroom_teacher_activity` وجود دارد اما ستون `classroom_group_id` هنوز وجود ندارد.
- version `20261213100000` در تاریخچهٔ migration منبع ثبت نشده است.

این نتیجه با وضعیت مورد انتظار شاخهٔ آزمایشی سازگار است: migration گروه‌بندی فقط در PR است و به production اعمال نشده است.


## روش رسمی و امن دریافت schema-only dump (راهنمای مدیر مجاز مدرسه)

طبق مستندات رسمی Supabase CLI:
- `supabase db dump` از پایگاه راه‌دور dump می‌گیرد.
- حالت پیش‌فرض، schema-only است؛ داده و custom roles را وارد dump نمی‌کند.
- schemaهای مدیریت‌شدهٔ Supabase مانند `auth` و `storage` و schemaهای متعلق به extensionها را کنار می‌گذارد.
- `--data-only` و `--role-only` نباید برای این کار استفاده شوند.

مرجع رسمی: https://supabase.com/docs/reference/cli/supabase-db-dump

### اجرای خصوصی توسط مدیر بزرگسالِ مجاز

این کار باید توسط مدیر بزرگسال مدرسه که مجوز مدیریت پایگاه اصلی را دارد، روی دستگاه امن خودش انجام شود؛ نه با ارسال connection string یا رمز پایگاه در گفتگو، GitHub، فایل عمومی یا پیام‌رسان.

۱. مدیر از داشبورد پروژهٔ اصلی، connection string پایگاه را از بخش Connect دریافت کند و آن را محرمانه نگه دارد.

۲. در یک محیط محلی امن با Supabase CLI و Docker نصب‌شده، متغیر اتصال را به‌صورت مخفی دریافت کند (مقدار را در history یا خروجی ترمینال چاپ نکند):

```bash
read -s SOURCE_DB_URL
export SOURCE_DB_URL
```

۳. در پوشه‌ای خصوصی و خارج از مخزن عمومی، فقط schema را dump کند:

```bash
supabase db dump --db-url "$SOURCE_DB_URL" -f ./frahoosh-schema-only.sql
unset SOURCE_DB_URL
```

در این دستور عمداً هیچ‌یک از گزینه‌های `--data-only` یا `--role-only` وجود ندارد. این فرمان باید فقط خروجی محلی بسازد و نباید به پروژهٔ مقصد وصل شود یا چیزی را در منبع تغییر دهد.

۴. فایل خروجی نباید به مخزن عمومی، PR، Issue، چت یا فضای اشتراکی بارگذاری شود. ابتدا باید به‌صورت محلی از نظر موارد زیر بازبینی شود:
- هرگونه مقدار محرمانه، کلید، رمز یا connection string
- نشانی‌ها و شناسه‌های production
- وابستگی به extensionها و schemaهای مدیریت‌شده
- تعریف توابع `SECURITY DEFINER`، `search_path`، مالکیت و grants
- RLS، policyها، triggerها، توابع و وابستگی‌های schema

۵. چون Supabase CLI به‌صورت پیش‌فرض schemaهای مدیریت‌شده و schemaهای متعلق به extensionها را حذف می‌کند، این dump به‌تنهایی سفارشی‌سازی‌های احتمالی `auth` و `storage` را تضمین نمی‌کند. آنها باید جداگانه از کاتالوگ و migrationهای موجود ممیزی شوند؛ نه اینکه schemaهای مدیریت‌شده به‌صورت کورکورانه جایگزین شوند.

۶. فایل dump فقط پس از بازبینی مدیر مجاز، از یک کانال خصوصی و کنترل‌شده برای مرحلهٔ تحلیل staging فراهم شود. پیش از هر restore یا migration، باید یک نسخهٔ پاک‌سازی‌شده و بازبینی‌شده ساخته شود. فایل خام production نباید وارد Git شود.

### محدودیت اقدام در این گفتگو

اتصال Supabase در این محیط فرمان CLI یا مسیر امن دریافت فایل dump ندارد. اجرای SQL کاتالوگی جایگزین قابل‌اعتماد `pg_dump` نیست. به‌علاوه، دریافت و انتقال ساختار پایگاه واقعی مدرسه نیازمند نظارت و تأیید مدیر بزرگسالِ مجاز است. بنابراین dump از اینجا دریافت یا به staging اعمال نشده است.
