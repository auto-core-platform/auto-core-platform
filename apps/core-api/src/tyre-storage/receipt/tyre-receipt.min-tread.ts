type TreadReading = {
  tread_inner_mm: { toString(): string } | null;
  tread_middle_mm: { toString(): string };
  tread_outer_mm: { toString(): string } | null;
};

/** Lowest measured point of a wheel (KDV 1967 § 4 Abs 4: minimum, never mean). */
export function lowestTreadMm(reading: TreadReading): number {
  const points = [
    reading.tread_inner_mm,
    reading.tread_middle_mm,
    reading.tread_outer_mm,
  ].flatMap((point) => (point === null ? [] : [Number(point.toString())]));
  return Math.min(...points);
}
