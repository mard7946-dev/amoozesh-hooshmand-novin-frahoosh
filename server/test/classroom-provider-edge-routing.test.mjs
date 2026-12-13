import test from "node:test";
import assert from "node:assert/strict";
import { normalizeClassCode, resolveTrustedClassroomGroup } from "../../supabase/functions/_shared/classroom-provider-routing.mjs";

test("maps all nine configured classes to the intended groups", () => {
  const cases = [
    ["۹/۱", "group-1"], ["۹/۲", "group-1"], ["۸/۱", "group-1"],
    ["۹/۳", "group-2"], ["۸/۲", "group-2"], ["۷/۲", "group-2"],
    ["۷/۱", "group-3"], ["۷/۳", "group-3"], ["۷/۴", "group-3"],
  ];
  for (const [className, groupId] of cases) {
    assert.equal(resolveTrustedClassroomGroup(className).groupId, groupId);
  }
});

test("normalizes Arabic/Persian digits and common separators", () => {
  assert.equal(normalizeClassCode("  ٧ - ١ "), "7/1");
  assert.equal(normalizeClassCode("۹–۳"), "9/3");
});

test("keeps LiveKit active and fails closed for unknown class names", () => {
  assert.deepEqual(resolveTrustedClassroomGroup("کلاس نامشخص"), {
    groupId: null,
    providerId: "livekit",
    status: "unmapped_livekit",
  });
});
