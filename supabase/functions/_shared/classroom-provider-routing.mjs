const GROUPS = Object.freeze({
  "9/1": "group-1",
  "9/2": "group-1",
  "8/1": "group-1",
  "9/3": "group-2",
  "8/2": "group-2",
  "7/2": "group-2",
  "7/1": "group-3",
  "7/3": "group-3",
  "7/4": "group-3",
});

export function normalizeClassCode(value) {
  return String(value ?? "")
    .trim()
    .replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[\s\u200c\u200f]+/g, "")
    .replace(/[-–—]/g, "/");
}

/**
 * Input must be the class_name returned by classroom-authorize after its
 * server-side school roster/schedule checks. Never pass a browser value.
 * Provider switching is intentionally not implemented: LiveKit remains the
 * only active provider until an adapter and its capacity are independently
 * verified and approved.
 */
export function resolveTrustedClassroomGroup(className) {
  const normalizedClass = normalizeClassCode(className);
  const groupId = GROUPS[normalizedClass] ?? null;
  return Object.freeze({
    groupId,
    providerId: "livekit",
    status: groupId ? "mapped_livekit" : "unmapped_livekit",
  });
}

/**
 * Stable namespace for group-owned classroom data. Unknown/ad-hoc classes are
 * isolated in their own namespace and never fall back to another group.
 */
export function classroomStorageScopeSegment(className) {
  return resolveTrustedClassroomGroup(className).groupId ?? "unmapped";
}
