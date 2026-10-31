// Coordinates follow the owner's sketch. They are schematic, not measurements.
export const RAIROCK_FLOOR = { width: 2000, height: 1120 };
export const RAIROCK_DIVIDER_Y = 350;

// One size per capacity, rotated when needed. A single-seater uses the same
// readable tabletop as a four-seater; capacity is shown by its single chair.
export function rairockTableSize(seats, upright = false) {
  if (seats <= 2) return { w: 64, h: 72 };
  const length = seats <= 4 ? 72 : Math.max(96, seats * 16);
  return upright ? { w: 64, h: length } : { w: length, h: 64 };
}

// Place by centre so rotated and differently sized tables share the same rows
// and columns. The centre cluster has a 200-unit column and 240-unit row pitch.
const table = (number, cx, cy, seats = 6, upright = false) => {
  const { w, h } = rairockTableSize(seats, upright);
  return { name: `Table ${number}`, seats, x: cx - w / 2, y: cy - h / 2, w, h };
};

export const RAIROCK_SKETCH_TABLES = [
  // Two tables inside the tent, then the table above the cashier.
  table(1, 188, 112, 6, true),
  table(2, 188, 272, 6, true),
  table(3, 188, 480, 4),
  // Three tables above the long divider.
  ...[500, 700, 900].map((x, i) => table(4 + i, x, 270, 4, true)),
  // Central cluster: three, two, then two four-seaters and one single-seater.
  table(7, 500, 480),
  table(8, 700, 480, 8),
  table(9, 900, 480, 8),
  table(10, 700, 720),
  table(11, 900, 720, 10),
  table(12, 700, 960, 4, true),
  table(13, 900, 960, 4, true),
  // Twelve upright tables, six in each of the two right-hand rows.
  ...[480, 960].flatMap((y, row) =>
    Array.from({ length: 6 }, (_, column) => table(14 + row * 6 + column, 1220 + column * 140, y, 6, true))),
  // Keep the established right-hand table numbers when adding the cropped table.
  table(26, 1100, 960, 1),
];
