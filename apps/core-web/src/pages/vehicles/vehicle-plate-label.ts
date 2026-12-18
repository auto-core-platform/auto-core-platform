const VIN_TAIL_LENGTH = 6

/** The plate, or "no plate" plus the last 6 VIN characters; just "no plate" when the VIN is missing too. Never a dash. */
export function vehiclePlateLabel(plate: string, vin: string, noPlateLabel: string): string {
  const trimmedPlate = plate.trim()
  if (trimmedPlate) return trimmedPlate
  const trimmedVin = vin.trim()
  return trimmedVin ? `${noPlateLabel} · …${trimmedVin.slice(-VIN_TAIL_LENGTH)}` : noPlateLabel
}
