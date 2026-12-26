import assert from "node:assert/strict";
import { buildExamSeating } from "../supabase/functions/_shared/exam-seating.mjs";

const config = { hall_count: 8, seats_per_hall: 30, rows_per_hall: 3, seats_per_row: 10 };
function roster(counts) {
  const grades = [["هفتم", counts.seventh], ["هشتم", counts.eighth], ["نهم", counts.ninth]];
  let id = 1;
  return grades.flatMap(([grade, count]) => Array.from({ length: count }, () => ({ id: id++, grade, class_name: grade + "/1" })));
}
function gradeAt(map, seat) { return map.get(seat).grade; }

for (const counts of [
  { seventh: 105, eighth: 46, ninth: 89 },
  { seventh: 104, eighth: 46, ninth: 90 },
  { seventh: 105, eighth: 45, ninth: 90 },
]) {
  const result = buildExamSeating(roster(counts), config, () => 0.37);
  const seats = result.assignments;
  assert.equal(seats.length, 240);
  assert.deepEqual(seats.map(item => Number(item.seat_no)), Array.from({ length: 240 }, (_, index) => index + 1));
  assert.equal(new Set(seats.map(item => String(item.student_id))).size, 240);
  assert.equal(result.halls.length, 8);
  assert.ok(result.halls.every(hall => hall.seventh + hall.eighth + hall.ninth === 30));
  assert.deepEqual(result.pair_counts, {
    seventhEighth: (counts.seventh + counts.eighth - counts.ninth) / 2,
    seventhNinth: (counts.seventh + counts.ninth - counts.eighth) / 2,
    eighthNinth: (counts.eighth + counts.ninth - counts.seventh) / 2,
  });

  const bySeat = new Map(seats.map(item => [Number(item.seat_no), item]));
  for (let hall = 0; hall < 8; hall++) {
    for (let row = 0; row < 3; row++) {
      for (let pair = 0; pair < 5; pair++) {
        const firstSeat = hall * 30 + row * 10 + pair * 2 + 1;
        const secondSeat = firstSeat + 1;
        const firstGrade = gradeAt(bySeat, firstSeat).grade;
        const secondGrade = gradeAt(bySeat, secondSeat).grade;
        assert.notEqual(firstGrade, secondGrade, "Adjacent seats must not contain students from the same grade");
        if (row > 0) {
          for (let side = 0; side < 2; side++) {
            const currentSeat = firstSeat + side;
            const seatBehind = currentSeat - 10;
            assert.notEqual(gradeAt(bySeat, currentSeat).grade, gradeAt(bySeat, seatBehind).grade,
              "Students directly behind one another must not be from the same grade");
          }
        }
      }
    }
  }
  for (let seat = 181; seat <= 240; seat += 2) {
    assert.deepEqual(
      [gradeAt(bySeat, seat).grade, gradeAt(bySeat, seat + 1).grade].sort(),
      ["هفتم", "نهم"].sort(),
      "The last two halls must contain only seventh–ninth pairs"
    );
  }
  assert.equal(result.halls.slice(6).reduce((sum, hall) => sum + hall.eighth, 0), 0);
}
assert.throws(() => buildExamSeating(roster({ seventh: 105, eighth: 46, ninth: 90 }), config), /دقیقاً 240 دانش‌آموز حاضر/);
assert.throws(() => buildExamSeating(roster({ seventh: 130, eighth: 40, ninth: 70 }), config), /جفت‌سازی بدون قرار گرفتن/);
console.log("Secure eight-hall exam seating checks passed.");
