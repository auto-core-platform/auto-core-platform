import type { VehicleMakeKey } from '../../vehicle/vehicle-make-brand.js';

export type PackageVersionWindow = {
  id: string;
  version: number;
  valid_from: Date;
  valid_to: Date | null;
  fit_make: string | null;
  fit_model: string | null;
  fit_year_from: number | null;
  fit_year_to: number | null;
};

export type PackageVehicleFacts = {
  make: string | null;
  model: string | null;
  year: number | null;
  /** Makes aliases comparable ("VW" fits a Volkswagen). */
  makeKey?: VehicleMakeKey;
};

function sameText(a: string | null, b: string | null): boolean {
  return (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
}

function sameMake(fitMake: string, vehicle: PackageVehicleFacts): boolean {
  const { make, makeKey } = vehicle;
  if (sameText(fitMake, make)) return true;
  return !!make && !!makeKey && makeKey(fitMake) === makeKey(make);
}

function dayKey(value: Date): number {
  return Math.floor(value.getTime() / 86_400_000);
}

export function isVersionValidOn(
  version: Pick<PackageVersionWindow, 'valid_from' | 'valid_to'>,
  businessDate: Date,
): boolean {
  const day = dayKey(businessDate);
  if (day < dayKey(version.valid_from)) {
    return false;
  }
  return version.valid_to === null || day <= dayKey(version.valid_to);
}

/** True when the version has no fitment limit or the vehicle satisfies every limit it sets. */
export function versionFitsVehicle(
  version: Pick<
    PackageVersionWindow,
    'fit_make' | 'fit_model' | 'fit_year_from' | 'fit_year_to'
  >,
  vehicle: PackageVehicleFacts,
): boolean {
  if (version.fit_make && !sameMake(version.fit_make, vehicle)) {
    return false;
  }
  if (version.fit_model && !sameText(version.fit_model, vehicle.model)) {
    return false;
  }
  const { fit_year_from: from, fit_year_to: to } = version;
  if (from === null && to === null) {
    return true;
  }
  if (vehicle.year === null) {
    return false;
  }
  return (
    (from === null || vehicle.year >= from) &&
    (to === null || vehicle.year <= to)
  );
}

/**
 * The version valid on the business date that fits the vehicle. Validity windows of one package never
 * overlap, so at most one version matches; null when none does.
 */
export function selectPackageVersion<T extends PackageVersionWindow>(
  versions: T[],
  businessDate: Date,
  vehicle: PackageVehicleFacts,
): T | null {
  const matches = versions.filter(
    (version) =>
      isVersionValidOn(version, businessDate) &&
      versionFitsVehicle(version, vehicle),
  );
  if (matches.length === 0) {
    return null;
  }
  return matches.reduce((best, next) =>
    next.version > best.version ? next : best,
  );
}

/** True when two validity windows share at least one day (open end = unbounded). */
export function windowsOverlap(
  a: Pick<PackageVersionWindow, 'valid_from' | 'valid_to'>,
  b: Pick<PackageVersionWindow, 'valid_from' | 'valid_to'>,
): boolean {
  const aEnd = a.valid_to ? dayKey(a.valid_to) : Number.POSITIVE_INFINITY;
  const bEnd = b.valid_to ? dayKey(b.valid_to) : Number.POSITIVE_INFINITY;
  return dayKey(a.valid_from) <= bEnd && dayKey(b.valid_from) <= aEnd;
}
