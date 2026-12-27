export function normalizeTimetableMatch(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u200c\u200d\u200e\u200f\u202a-\u202e\u0640]/g, "")
    .replace(/[\u064b-\u065f\u0670]/g, "")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ی")
    .replace(/ة/g, "ه")
    .replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/\u0621/g, "")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

export function normalizeClassMatch(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u200c\u200d\u200e\u200f\u202a-\u202e\u0640]/g, "")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, character => character === "/" ? "/" : "");
}

export function normalizeSubjectMatch(value) {
  const normalized = normalizeTimetableMatch(value)
    .replace(/املای/g, "املا")
    .replace(/انشای/g, "انشا");

  // The exam planner uses formal curriculum titles while the weekly
  // timetable stores shorter subject labels. Resolve only known equivalents.
  const aliases = new Map([
    [normalizeTimetableMatch("دینی ( از من تا خدا )"), "دینی"],
    [normalizeTimetableMatch("دینی و پیام آسمانی ( از من تا خدا )"), "دینی"],
    [normalizeTimetableMatch("ریاضیات"), "ریاضی"],
    [normalizeTimetableMatch("علوم تجربی"), "علوم"],
    [normalizeTimetableMatch("مطالعات اجتماعی"), "مطالعات"],
    [normalizeTimetableMatch("زبان انگلیسی"), "زبان"],
    [normalizeTimetableMatch("تفکر و سبک زندگی"), "تفکر"],
    [normalizeTimetableMatch("آمادگی دفاعی"), "دفاعی"],
    [normalizeTimetableMatch("املای فارسی"), "املا/انشا"],
    [normalizeTimetableMatch("املاء فارسی"), "املا/انشا"],
    [normalizeTimetableMatch("نگارش و انشای فارسی"), "املا/انشا"],
  ]);

  return normalizeTimetableMatch(aliases.get(normalized) ?? normalized);
}

export function findScheduledTeacher(entries, className, subject) {
  const classKey = normalizeClassMatch(className);
  const subjectKey = normalizeSubjectMatch(subject);
  if (!classKey || !subjectKey) return { teacherName: "", candidates: [] };

  const candidates = [];
  const seen = new Set();
  for (const entry of entries ?? []) {
    if (normalizeClassMatch(entry?.class_name) !== classKey) continue;
    if (normalizeSubjectMatch(entry?.subject) !== subjectKey) continue;
    const teacherName = String(entry?.teacher_name ?? "").trim();
    const teacherKey = normalizeTimetableMatch(teacherName);
    if (!teacherKey || seen.has(teacherKey)) continue;
    seen.add(teacherKey);
    candidates.push(teacherName);
  }
  return { teacherName: candidates.length === 1 ? candidates[0] : "", candidates };
}
