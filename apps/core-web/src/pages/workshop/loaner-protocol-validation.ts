export type LoanerProtocolErrors = {
  odometer?: "odometerRequired";
  fuel?: "fuelRequired" | "fuelRange";
  licence?: "licenceRequired";
};

/** Empty or whitespace-only input is "missing", never 0. */
export function parseRequiredNumber(raw: string): number | null {
  if (raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

export function validateLoanerProtocol(input: {
  odometer: string;
  fuel: string;
  licenceChecked?: boolean;
}): LoanerProtocolErrors {
  const errors: LoanerProtocolErrors = {};
  const odometer = parseRequiredNumber(input.odometer);
  if (odometer === null || odometer < 0) errors.odometer = "odometerRequired";
  const fuel = parseRequiredNumber(input.fuel);
  if (fuel === null)
    errors.fuel = input.fuel.trim() === "" ? "fuelRequired" : "fuelRange";
  else if (fuel < 0 || fuel > 100) errors.fuel = "fuelRange";
  if (input.licenceChecked === false) errors.licence = "licenceRequired";
  return errors;
}

export function hasLoanerProtocolErrors(errors: LoanerProtocolErrors) {
  return Object.keys(errors).length > 0;
}
