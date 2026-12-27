import assert from "node:assert/strict";
import { buildExamSeating } from "../supabase/functions/_shared/exam-seating.mjs";

const config = { hall_count: 8, seats_per_hall: 30, rows_per_hall: 3, seats_per_row: 10 };
function roster(counts) {
  const grades = [["هفتم", counts.seventh], ["هشتم", counts.eighth], ["نهم", counts.ninth]];
  let id = 1;
  return grades.flatMap(([grade, count]) => Array.from({ length: count }, () => ({ id: id++, grade, class_name: grade + "/1" })));
}
function verify(result, expectedCount) {
  const seats = result.assignments;
  assert.equal(seats.length, expectedCount);
  assert.equal(new Set(seats.map(item => String(item.student_id))).size, expectedCount);
  assert.deepEqual(seats.map(item => Number(item.seat_no)), Array.from({ length: expectedCount }, (_, index) => index + 1));
  assert.equal(result.halls.length, 8);
  const bySeat = new Map(seats.map(item => [Number(item.seat_no), item]));
  for (let hall = 0; hall < 8; hall++) {
    for (let row = 0; row < 3; row++) {
      for (let pair = 0; pair < 5; pair++) {
        const firstSeat = hall * 30 + row * 10 + pair * 2 + 1;
        const first = bySeat.get(firstSeat), second = bySeat.get(firstSeat + 1);
        if (first && second) assert.notEqual(first.grade, second.grade, "Adjacent seats must contain different grades");
        if (row > 0) {
          for (let side = 0; side < 2; side++) {
            const current = bySeat.get(firstSeat + side), behind = bySeat.get(firstSeat + side - 10);
            if (current && behind) assert.notEqual(current.grade, behind.grade, "Students directly behind must be from different grades");
          }
        }
      }
    }
  }
  assert.equal(result.halls.slice(6).reduce((sum, hall) => sum + hall.eighth, 0), 0);
  assert.equal(result.halls.reduce((sum, hall) => sum + hall.seventh + hall.eighth + hall.ninth, 0), expectedCount);
  if (expectedCount === 238) {
    assert.equal(bySeat.has(239), false);
    assert.equal(bySeat.has(240), false);
    assert.equal(result.halls[7].seventh + result.halls[7].ninth, 28);
  } else {
    assert.equal(bySeat.size, 240);
  }
  for (let seat = 181; seat <= 240; seat += 2) {
    const first = bySeat.get(seat), second = bySeat.get(seat + 1);
    if (!first && !second) continue;
    assert.ok(first && second, "Only a complete final pair may be left empty");
    assert.deepEqual([first.grade, second.grade].sort(), ["هفتم", "نهم"].sort(),
      "The last two halls must contain only seventh–ninth pairs");
  }
}

for (const counts of [
  { seventh: 105, eighth: 46, ninth: 89 },
  { seventh: 104, eighth: 46, ninth: 90 },
  { seventh: 105, eighth: 45, ninth: 90 },
]) {
  const result = buildExamSeating(roster(counts), config, () => 0.37);
  verify(result, 240);
  assert.deepEqual(result.pair_counts, {
    seventhEighth: (counts.seventh + counts.eighth - counts.ninth) / 2,
    seventhNinth: (counts.seventh + counts.ninth - counts.eighth) / 2,
    eighthNinth: (counts.eighth + counts.ninth - counts.seventh) / 2,
  });
}

const currentRoster = roster({ seventh: 102, eighth: 49, ninth: 87 });
const examOne = buildExamSeating(currentRoster, config, () => 0.37);
const examTwo = buildExamSeating(currentRoster, config, () => 0.83);
verify(examOne, 238);
verify(examTwo, 238);
assert.notDeepEqual(
  examOne.assignments.map(item => item.student_id),
  examTwo.assignments.map(item => item.student_id),
  "A later exam must receive a fresh student-to-seat allocation"
);
assert.deepEqual(examOne.pair_counts, { seventhEighth: 32, seventhNinth: 70, eighthNinth: 17 });
assert.throws(() => buildExamSeating(roster({ seventh: 105, eighth: 46, ninth: 90 }), config), /240 یا 238/);
assert.throws(() => buildExamSeating(roster({ seventh: 130, eighth: 40, ninth: 70 }), config), /جفت‌سازی بدون قرار گرفتن/);
console.log("Secure per-session eight-hall exam seating checks passed.");
