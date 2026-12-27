const DEFAULT_SEATING_CONFIG = Object.freeze({
  hall_count: 8,
  seats_per_hall: 30,
  rows_per_hall: 3,
  seats_per_row: 10,
});

export function normalizeSeatingConfig(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  const config = {
    hall_count: Number(source.hall_count ?? DEFAULT_SEATING_CONFIG.hall_count),
    seats_per_hall: Number(source.seats_per_hall ?? DEFAULT_SEATING_CONFIG.seats_per_hall),
    rows_per_hall: Number(source.rows_per_hall ?? DEFAULT_SEATING_CONFIG.rows_per_hall),
    seats_per_row: Number(source.seats_per_row ?? DEFAULT_SEATING_CONFIG.seats_per_row),
  };
  if (!Object.values(config).every(Number.isInteger) ||
      config.hall_count < 3 || config.hall_count > 20 ||
      config.seats_per_hall < 2 || config.seats_per_hall > 100 ||
      config.rows_per_hall < 1 || config.rows_per_hall > 10 ||
      config.seats_per_row < 2 || config.seats_per_row > 20 ||
      config.seats_per_row % 2 !== 0 ||
      config.rows_per_hall * config.seats_per_row !== config.seats_per_hall) {
    throw new Error("تنظیم سالن‌ها معتبر نیست؛ تعداد صندلی هر سالن باید برابر حاصل‌ضرب ردیف‌ها در صندلی‌های هر ردیف باشد و هر ردیف تعداد زوج صندلی داشته باشد.");
  }
  return config;
}

function gradeKey(value) {
  const normalized = String(value ?? "")
    .replace(/[يى]/g, "ی").replace(/ك/g, "ک")
    .replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[\s‌]+/g, "").toLowerCase();
  if (normalized.includes("هفتم") || /^(?:پایه)?7$/.test(normalized)) return "seventh";
  if (normalized.includes("هشتم") || /^(?:پایه)?8$/.test(normalized)) return "eighth";
  if (normalized.includes("نهم") || /^(?:پایه)?9$/.test(normalized)) return "ninth";
  return "";
}

function shuffle(items, random) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    const target = Math.floor(random() * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

function distributeEvenly(total, buckets) {
  const result = Array(buckets).fill(0);
  for (let index = 0; index < total; index++) result[index % buckets]++;
  return result;
}

function distributeWithinCapacities(total, capacities) {
  const result = Array(capacities.length).fill(0);
  let remaining = total;
  while (remaining > 0) {
    let progressed = false;
    for (let index = 0; index < capacities.length && remaining > 0; index++) {
      if (result[index] >= capacities[index]) continue;
      result[index]++;
      remaining--;
      progressed = true;
    }
    if (!progressed) throw new Error("توزیع پایهٔ هشتم در سالن‌های مختلط با ظرفیت جفت‌ها سازگار نیست.");
  }
  return result;
}

function orientPair(pair, previous, random) {
  const options = random() < 0.5 ? [pair, [...pair].reverse()] : [[...pair].reverse(), pair];
  if (!previous) return options[0];
  const valid = options.filter(candidate =>
    candidate[0] !== previous[0] && candidate[1] !== previous[1]
  );
  if (!valid.length) throw new Error("چیدمان امن ردیف‌ها ممکن نیست؛ ترکیب پایه‌ها را بررسی کنید.");
  return valid[0];
}

export function buildExamSeating(pupils, rawConfig = {}, random = Math.random) {
  const config = normalizeSeatingConfig(rawConfig);
  const capacity = config.hall_count * config.seats_per_hall;
  if (!Array.isArray(pupils) || ![capacity, capacity - 2].includes(pupils.length)) {
    throw new Error("برای چیدمان " + capacity + " صندلی، باید " + capacity + " یا " + (capacity - 2) + " دانش‌آموز حاضر انتخاب شود؛ غایبان را پیش از انتشار مشخص کنید.");
  }
  const ids = pupils.map(pupil => String(pupil?.id ?? ""));
  if (ids.some(id => !id) || new Set(ids).size !== ids.length) {
    throw new Error("شناسهٔ دانش‌آموزان باید کامل و یکتا باشد.");
  }

  const queues = { seventh: [], eighth: [], ninth: [] };
  for (const pupil of pupils) {
    const grade = gradeKey(pupil.grade);
    if (!grade) throw new Error("پایهٔ یکی از دانش‌آموزان قابل تشخیص نیست؛ انتشار متوقف شد.");
    queues[grade].push(pupil);
  }
  const seventh = queues.seventh.length;
  const eighth = queues.eighth.length;
  const ninth = queues.ninth.length;
  const pairCounts = {
    seventhEighth: (seventh + eighth - ninth) / 2,
    seventhNinth: (seventh + ninth - eighth) / 2,
    eighthNinth: (eighth + ninth - seventh) / 2,
  };
  if (!Object.values(pairCounts).every(value => Number.isInteger(value) && value >= 0)) {
    throw new Error("با آمار فعلی پایه‌ها، جفت‌سازی بدون قرار گرفتن دو دانش‌آموز هم‌پایه کنار هم ممکن نیست.");
  }

  const pairsPerHall = config.seats_per_hall / 2;
  const mixedHallCount = config.hall_count - 2;
  const emptyPairs = pupils.length === capacity - 2 ? 1 : 0;
  const finalHallsPairCount = pairsPerHall * 2 - emptyPairs;
  if (pairCounts.seventhNinth < finalHallsPairCount) {
    throw new Error("برای اینکه دو سالن پایانی فقط جفت‌های هفتم و نهم داشته باشند، تعداد دانش‌آموزان این دو پایه کافی نیست.");
  }

  const eighthTargets = distributeEvenly(eighth, mixedHallCount);
  if (eighthTargets.some(count => count > pairsPerHall)) {
    throw new Error("تعداد دانش‌آموزان هشتم برای توزیع در سالن‌های مختلط بیش از ظرفیت جفت‌ها است.");
  }
  const eighthNinthByHall = distributeWithinCapacities(pairCounts.eighthNinth, eighthTargets);
  const seventhEighthByHall = eighthTargets.map((count, index) => count - eighthNinthByHall[index]);
  const seventhNinthByHall = eighthTargets.map(count => pairsPerHall - count);
  if (seventhEighthByHall.reduce((sum, value) => sum + value, 0) !== pairCounts.seventhEighth ||
      seventhNinthByHall.reduce((sum, value) => sum + value, 0) + finalHallsPairCount !== pairCounts.seventhNinth) {
    throw new Error("آمار پایه‌ها با الگوی سالن‌های مختلط و دو سالن هفتم–نهم سازگار نیست.");
  }

  for (const grade of Object.keys(queues)) queues[grade] = shuffle(queues[grade], random);
  const cursor = { seventh: 0, eighth: 0, ninth: 0 };
  const assignments = [];
  const hallSummaries = [];

  for (let hallIndex = 0; hallIndex < config.hall_count; hallIndex++) {
    const pairTypes = [];
    if (hallIndex < mixedHallCount) {
      for (let index = 0; index < seventhEighthByHall[hallIndex]; index++) pairTypes.push(["seventh", "eighth"]);
      for (let index = 0; index < seventhNinthByHall[hallIndex]; index++) pairTypes.push(["seventh", "ninth"]);
      for (let index = 0; index < eighthNinthByHall[hallIndex]; index++) pairTypes.push(["eighth", "ninth"]);
    } else {
      const pairsInHall = pairsPerHall - (emptyPairs && hallIndex === config.hall_count - 1 ? 1 : 0);
      for (let index = 0; index < pairsInHall; index++) pairTypes.push(["seventh", "ninth"]);
    }
    const orderedPairs = shuffle(pairTypes, random);
    const previousRows = [];
    const hallCounts = { seventh: 0, eighth: 0, ninth: 0 };

    for (let rowIndex = 0; rowIndex < config.rows_per_hall; rowIndex++) {
      const rowPairs = [];
      for (let pairColumn = 0; pairColumn < config.seats_per_row / 2; pairColumn++) {
        const pairIndex = rowIndex * (config.seats_per_row / 2) + pairColumn;
        const pairType = orderedPairs[pairIndex];
        if (!pairType) {
          rowPairs.push(null);
          continue;
        }
        const oriented = orientPair(pairType, rowIndex ? previousRows[pairColumn] : null, random);
        rowPairs.push(oriented);
        for (let side = 0; side < 2; side++) {
          const grade = oriented[side];
          const pupil = queues[grade][cursor[grade]++];
          if (!pupil) throw new Error("تعداد دانش‌آموزان یکی از پایه‌ها با جفت‌های محاسبه‌شده هم‌خوانی ندارد.");
          const seatInHall = rowIndex * config.seats_per_row + pairColumn * 2 + side + 1;
          const seatNo = hallIndex * config.seats_per_hall + seatInHall;
          assignments.push({
            student_id: pupil.id,
            grade: pupil.grade,
            seat_no: String(seatNo),
            hall_no: hallIndex + 1,
            row_no: rowIndex + 1,
            seat_in_hall: seatInHall,
            pair_no: rowIndex * (config.seats_per_row / 2) + pairColumn + 1,
            side: side + 1,
          });
          hallCounts[grade]++;
        }
      }
      previousRows.splice(0, previousRows.length, ...rowPairs);
    }
    const expectedPairs = pairsPerHall - (emptyPairs && hallIndex === config.hall_count - 1 ? 1 : 0);
    if (pairTypes.length !== expectedPairs) throw new Error("تعداد جفت‌های یکی از سالن‌ها با ظرفیت سالن برابر نیست.");
    hallSummaries.push({ hall_no: hallIndex + 1, ...hallCounts });
  }

  if (Object.entries(queues).some(([grade, list]) => cursor[grade] !== list.length)) {
    throw new Error("همهٔ دانش‌آموزان در چیدمان صندلی قرار نگرفتند.");
  }
  assignments.sort((a, b) => Number(a.seat_no) - Number(b.seat_no));
  return { assignments, halls: hallSummaries, config, pair_counts: pairCounts };
}
