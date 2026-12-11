export type LoanerProtocolErrors = {
  odometer?:
    | "odometerRequired"
    | "odometerInvalid"
    | "odometerBelowOut"
    | "odometerBelowLast"
    | "odometerJumpUnconfirmed";
  fuel?: "fuelRequired" | "fuelRange";
  licence?: "licenceRequired";
};

/** A hand-over reading more than this many km above the last known one needs a confirmation. */
export const LOANER_ODOMETER_JUMP_KM = 1000;

/** True when the reading is far above the last known odometer (never for a lower or equal one). */
export function isLoanerOdometerJump(
  raw: string,
  lastOdometer: number | null | undefined,
): boolean {
  const value = parseRequiredNumber(raw);
  return (
    value !== null &&
    lastOdometer != null &&
    value - lastOdometer > LOANER_ODOMETER_JUMP_KM
  );
}

/** Empty or whitespace-only input is "missing", never 0. */
function parseRequiredNumber(raw: string): number | null {
  if (raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

export function validateLoanerProtocol(input: {
  odometer: string;
  fuel: string;
  licenceChecked?: boolean;
  /** Odometer at hand-over: a return reading below it is rejected. */
  minOdometer?: number | null;
  /** Hand-over only: last known vehicle odometer; lower is rejected, a big jump needs `jumpConfirmed`. */
  lastOdometer?: number | null;
  jumpConfirmed?: boolean;
}): LoanerProtocolErrors {
  const errors: LoanerProtocolErrors = {};
  const odometer = parseRequiredNumber(input.odometer);
  if (input.odometer.trim() === "") errors.odometer = "odometerRequired";
  else if (odometer === null || odometer < 0 || !Number.isInteger(odometer))
    errors.odometer = "odometerInvalid";
  else if (input.minOdometer != null && odometer < input.minOdometer)
    errors.odometer = "odometerBelowOut";
  else if (input.lastOdometer != null && odometer < input.lastOdometer)
    errors.odometer = "odometerBelowLast";
  else if (
    isLoanerOdometerJump(input.odometer, input.lastOdometer) &&
    !input.jumpConfirmed
  )
    errors.odometer = "odometerJumpUnconfirmed";
  const fuel = parseRequiredNumber(input.fuel);
  if (fuel === null)
    errors.fuel = input.fuel.trim() === "" ? "fuelRequired" : "fuelRange";
  else if (fuel < 0 || fuel > 100 || !Number.isInteger(fuel)) errors.fuel = "fuelRange";
  if (input.licenceChecked === false) errors.licence = "licenceRequired";
  return errors;
}

export function hasLoanerProtocolErrors(errors: LoanerProtocolErrors) {
  return Object.keys(errors).length > 0;
}
