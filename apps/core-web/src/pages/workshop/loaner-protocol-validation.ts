export type LoanerProtocolErrors = {
  odometer?: "odometerRequired" | "odometerInvalid" | "odometerBelowOut";
  fuel?: "fuelRequired" | "fuelRange";
  licence?: "licenceRequired";
};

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
}): LoanerProtocolErrors {
  const errors: LoanerProtocolErrors = {};
  const odometer = parseRequiredNumber(input.odometer);
  if (input.odometer.trim() === "") errors.odometer = "odometerRequired";
  else if (odometer === null || odometer < 0 || !Number.isInteger(odometer))
    errors.odometer = "odometerInvalid";
  else if (input.minOdometer != null && odometer < input.minOdometer)
    errors.odometer = "odometerBelowOut";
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
