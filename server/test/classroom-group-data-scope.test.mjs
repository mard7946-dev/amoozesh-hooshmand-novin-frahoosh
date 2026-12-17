import test from "node:test";
import assert from "node:assert/strict";
import {
  classroomStorageScopeSegment,
  resolveTrustedClassroomGroup,
} from "../../supabase/functions/_shared/classroom-provider-routing.mjs";

test("assigns each official class to a stable, isolated group namespace", () => {
  const cases = [
    ["۹/۱", "group-1"], ["۹/۲", "group-1"], ["۸/۱", "group-1"],
    ["۹/۳", "group-2"], ["۸/۲", "group-2"], ["۷/۲", "group-2"],
    ["۷/۱", "group-3"], ["۷/۳", "group-3"], ["۷/۴", "group-3"],
  ];
  for (const [className, expected] of cases) {
    assert.equal(classroomStorageScopeSegment(className), expected);
  }
});

test("unknown, ad-hoc and empty classes fail closed into a separate namespace", () => {
  for (const value of ["", "کلاس نامشخص", "جلسه مهمان", null, undefined]) {
    assert.equal(classroomStorageScopeSegment(value), "unmapped");
    assert.equal(resolveTrustedClassroomGroup(value).groupId, null);
  }
});

test("never aliases unknown classes to one of the configured groups", () => {
  const official = new Set(["group-1", "group-2", "group-3"]);
  for (const value of ["7/5", "8/3", "9/4", "کلاس ۷/۱ مهمان"]) {
    assert.equal(official.has(classroomStorageScopeSegment(value)), false);
  }
});
