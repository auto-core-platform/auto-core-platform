import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  LOANER_PROTOCOL_ALREADY_SIGNED,
  LOANER_PROTOCOL_NOT_SIGNABLE,
  LOANER_DEDUCTIBLE_ACK_REQUIRED,
  LOANER_SIGNATURE_INVALID,
  LOANER_ABROAD_COUNTRIES_REQUIRED,
  LOANER_DRIVER_DETAILS_REQUIRED,
  LOANER_LICENCE_EXPIRED,
  LOANER_LICENCE_VALIDITY_REQUIRED,
  LOANER_ALREADY_RETURNED,
  LOANER_BOOKING_OVERLAP,
  LOANER_CHARGE_AMOUNT_REQUIRED,
  LOANER_CHARGE_ATTACHMENT_REQUIRED,
  LOANER_CHARGE_NOT_RETURNED,
  LOANER_FUEL_SETUP_MISSING,
  LOANER_NON_TAXABLE_ACCOUNT_MISSING,
  LOANER_NON_TAXABLE_GROUP_INVALID,
  LOANER_FEE_NOT_CUSTOMER_BORNE,
  LOANER_FEE_NOT_OPEN,
  LOANER_FEE_REASON_REQUIRED,
  LOANER_RATE_REASON_REQUIRED,
  LOANER_FLEET_DELETE_BLOCKED,
  LOANER_FLEET_NOT_BOOKABLE,
  LOANER_FORBIDDEN_WRITE,
  LOANER_INVALID_HANDOVER_STATE,
  LOANER_NO_SHOW_TOO_EARLY,
  LOANER_EARLY_HANDOVER_CONFIRM_REQUIRED,
  LOANER_ODOMETER_IN_INVALID,
  LOANER_ODOMETER_IN_CONFIRM_REQUIRED,
  LOANER_RETURN_NOT_CORRECTABLE,
  LOANER_CORRECTION_REASON_REQUIRED,
  LOANER_CORRECTION_EMPTY,
  LOANER_CORRECTION_ABOVE_NEXT_HANDOVER,
  LOANER_PERIOD_END_IN_PAST,
  LOANER_HANDOVER_END_REQUIRED,
  LOANER_LONG_PERIOD_CONFIRM_REQUIRED,
  LOANER_PICKERL_EXPIRED,
  LOANER_RETURN_TIME_BEFORE_HANDOVER,
  LOANER_TIME_IN_FUTURE,
  LOANER_TIME_OVERLAP,
  LOANER_TIME_REASON_REQUIRED,
  LOANER_ODOMETER_JUMP_CONFIRM_REQUIRED,
  LOANER_ODOMETER_OUT_BELOW_LAST,
  LOANER_ORDER_CUSTOMER_MISMATCH,
  LOANER_ORDER_NOT_OPEN,
  LOANER_RETURN_BEFORE_HANDOVER,
  LOANER_VEHICLE_ALREADY_IN_FLEET,
  LOANER_VEHICLE_CUSTOMER_OWNED,
  LOANER_VEHICLE_ON_LOAN,
  LOANER_VEHICLE_OVERDUE,
  LOANER_VEHICLE_OPEN_ORDER,
} from './loaner.constants.js';

export type LoanerOverlapCustomer = {
  first_name: string;
  last_name: string;
  company_name: string | null;
};

export interface LoanerOverlapPeriod {
  from: Date;
  to: Date;
}

const LOANER_DISPLAY_TIME_ZONE = 'Europe/Vienna';

const loanerPeriodFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: LOANER_DISPLAY_TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Locale-neutral `dd.MM.yyyy HH:mm` in the workshop time zone, used as client copy parameter. */
export function formatLoanerPeriodBound(value: Date): string {
  const parts = Object.fromEntries(
    loanerPeriodFormat.formatToParts(value).map((p) => [p.type, p.value]),
  );
  return `${parts.day}.${parts.month}.${parts.year} ${parts.hour}:${parts.minute}`;
}

function loanerOverlapCustomerLabel(customer: LoanerOverlapCustomer): string {
  return (
    customer.company_name ||
    [customer.first_name, customer.last_name].filter(Boolean).join(' ')
  );
}

/** The body carries the booked period so the client copy can name it. */
export function loanerOverlapException(
  period?: LoanerOverlapPeriod,
  nextCustomer?: LoanerOverlapCustomer | null,
): ConflictException {
  return new ConflictException({
    code: LOANER_BOOKING_OVERLAP,
    message: 'The loaner vehicle already has an overlapping active booking.',
    ...(period && {
      bookedFrom: formatLoanerPeriodBound(period.from),
      bookedTo: formatLoanerPeriodBound(period.to),
    }),
    ...(period &&
      nextCustomer && {
        // Only the display name of the follow-up customer; the client-safe filter lets `bookedBy` through.
        bookedBy: loanerOverlapCustomerLabel(nextCustomer),
        conflict: {
          customerLabel: loanerOverlapCustomerLabel(nextCustomer),
          plannedFrom: period.from.toISOString(),
          plannedTo: period.to.toISOString(),
        },
      }),
  });
}

export function loanerForbiddenWriteException(): ForbiddenException {
  return new ForbiddenException({
    code: LOANER_FORBIDDEN_WRITE,
    message:
      'You do not have permission to modify loaner vehicles or bookings.',
  });
}

export function loanerReturnBeforeHandoverException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_RETURN_BEFORE_HANDOVER,
    message: 'The booking must be handed over before it can be returned.',
  });
}

export function loanerOdometerInInvalidException(
  minOdometer?: number,
): BadRequestException {
  return new BadRequestException({
    code: LOANER_ODOMETER_IN_INVALID,
    message:
      'Return odometer must be greater than or equal to handover odometer.',
    ...(minOdometer !== undefined && { minOdometer: String(minOdometer) }),
  });
}

export function loanerOdometerOutBelowLastException(
  lastOdometer: number,
): BadRequestException {
  return new BadRequestException({
    code: LOANER_ODOMETER_OUT_BELOW_LAST,
    message:
      'Handover odometer must not be below the last known odometer of the vehicle.',
    minOdometer: String(lastOdometer),
  });
}

export function loanerOdometerJumpConfirmRequiredException(
  lastOdometer: number,
): ConflictException {
  return new ConflictException({
    code: LOANER_ODOMETER_JUMP_CONFIRM_REQUIRED,
    message:
      'Handover odometer is far above the last known odometer; confirm to proceed.',
    lastOdometer: String(lastOdometer),
  });
}

export function loanerEarlyHandoverConfirmRequiredException(
  plannedFrom: Date,
): ConflictException {
  return new ConflictException({
    code: LOANER_EARLY_HANDOVER_CONFIRM_REQUIRED,
    message:
      'Booking starts later; confirm to hand over now and move the start to now.',
    plannedFrom: formatLoanerPeriodBound(plannedFrom),
  });
}

/** A reservation cannot be a no-show before its planned pickup time. */
export function loanerNoShowTooEarlyException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_NO_SHOW_TOO_EARLY,
    message:
      'A reservation can only be marked as no-show after its planned start.',
  });
}

export function loanerAlreadyReturnedException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_ALREADY_RETURNED,
    message: 'This loaner booking has already been returned or closed.',
  });
}

export function loanerInvalidHandoverStateException(
  message = 'Booking must be reserved before handover.',
): BadRequestException {
  return new BadRequestException({
    code: LOANER_INVALID_HANDOVER_STATE,
    message,
  });
}

export function loanerVehicleOnLoanException(): ConflictException {
  return new ConflictException({
    code: LOANER_VEHICLE_ON_LOAN,
    message: 'This loaner vehicle is already handed over on another booking.',
  });
}

export function loanerVehicleOverdueException(): ConflictException {
  return new ConflictException({
    code: LOANER_VEHICLE_OVERDUE,
    message:
      'This loaner vehicle is overdue and has not been returned yet. It cannot be reserved until it is back.',
  });
}

export function loanerVehicleOpenOrderException(
  orderNumber: string,
): ConflictException {
  return new ConflictException({
    code: LOANER_VEHICLE_OPEN_ORDER,
    message: `The loaner vehicle is occupied by the open workshop order ${orderNumber}.`,
    orderNumber,
  });
}

export function loanerFleetDeleteBlockedException(): ConflictException {
  return new ConflictException({
    code: LOANER_FLEET_DELETE_BLOCKED,
    message: 'Cannot remove a loaner vehicle that has booking history.',
  });
}

export function loanerFleetNotBookableException(
  message = 'This loaner vehicle cannot be booked in its current state.',
): BadRequestException {
  return new BadRequestException({
    code: LOANER_FLEET_NOT_BOOKABLE,
    message,
  });
}

/** A customer's own vehicle cannot join the fleet; `ownerName` names the holder for the client copy. */
export function loanerVehicleCustomerOwnedException(
  ownerName: string,
): BadRequestException {
  return new BadRequestException({
    code: LOANER_VEHICLE_CUSTOMER_OWNED,
    message:
      'A vehicle owned by a customer cannot be added to the loaner fleet.',
    ownerName,
  });
}

/** The vehicle is already a fleet row; `displayName` names that row for the client copy. */
export function loanerVehicleAlreadyInFleetException(
  displayName: string,
): ConflictException {
  return new ConflictException({
    code: LOANER_VEHICLE_ALREADY_IN_FLEET,
    message: 'This vehicle is already in the loaner fleet.',
    displayName,
  });
}

export function loanerFeeReasonRequiredException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_FEE_REASON_REQUIRED,
    message:
      'A reason is required when the proposed loaner cost is changed or not charged to the customer.',
  });
}

export function loanerOrderCustomerMismatchException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_ORDER_CUSTOMER_MISMATCH,
    message: 'This workshop order belongs to a different customer.',
  });
}

export function loanerOrderNotOpenException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_ORDER_NOT_OPEN,
    message: 'This workshop order is already completed, invoiced or cancelled.',
  });
}

export function loanerPeriodEndInPastException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_PERIOD_END_IN_PAST,
    message: 'The planned end of a loaner booking must not be in the past.',
  });
}

export function loanerHandOverEndRequiredException(
  plannedTo: Date,
): ConflictException {
  return new ConflictException({
    code: LOANER_HANDOVER_END_REQUIRED,
    message: 'The planned end has passed; a new planned end is required.',
    plannedTo: formatLoanerPeriodBound(plannedTo),
  });
}

export function loanerLongPeriodConfirmRequiredException(
  maxDays: number,
): ConflictException {
  return new ConflictException({
    code: LOANER_LONG_PERIOD_CONFIRM_REQUIRED,
    message: 'This loan is unusually long; confirm to proceed.',
    maxDays: String(maxDays),
  });
}

/** `latestValidUntil` is YYYY-MM-DD, the last day of the tolerance period. */
export function loanerPickerlExpiredException(
  latestValidUntil: string,
): ConflictException {
  const validUntil = latestValidUntil.split('-').reverse().join('.');
  return new ConflictException({
    code: LOANER_PICKERL_EXPIRED,
    message: `The Pickerl expired; hand-over was possible until ${validUntil}.`,
    params: { validUntil },
  });
}

/** The cost is already billed, on a workshop order, waived or unknown. */
export function loanerFeeNotOpenException(): ConflictException {
  return new ConflictException({
    code: LOANER_FEE_NOT_OPEN,
    message: 'This loaner cost is no longer open.',
  });
}

export function loanerFeeNotCustomerBorneException(): ConflictException {
  return new ConflictException({
    code: LOANER_FEE_NOT_CUSTOMER_BORNE,
    message:
      'Goodwill and warranty loaner cost cannot be invoiced to the customer.',
  });
}

export function loanerOdometerInConfirmRequiredException(
  drivenKm: number,
  days: number,
): ConflictException {
  return new ConflictException({
    code: LOANER_ODOMETER_IN_CONFIRM_REQUIRED,
    message:
      'Return odometer is unusually far above the handover reading; confirm to proceed.',
    drivenKm: String(drivenKm),
    days: String(days),
  });
}

export function loanerReturnNotCorrectableException(): ConflictException {
  return new ConflictException({
    code: LOANER_RETURN_NOT_CORRECTABLE,
    message:
      'Only the last return of a loaner vehicle can be corrected; reload and try again.',
  });
}

export function loanerCorrectionReasonRequiredException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_CORRECTION_REASON_REQUIRED,
    message: 'A reason is required to correct a return.',
  });
}

export function loanerCorrectionEmptyException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_CORRECTION_EMPTY,
    message: 'The correction does not change anything.',
  });
}

export function loanerCorrectionAboveNextHandoverException(
  maxOdometer: number,
): ConflictException {
  return new ConflictException({
    code: LOANER_CORRECTION_ABOVE_NEXT_HANDOVER,
    message:
      'The return odometer must not be above the reading of the following handover.',
    maxOdometer: String(maxOdometer),
  });
}

export function loanerTimeInFutureException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_TIME_IN_FUTURE,
    message: 'The time of a handover or return must not be in the future.',
  });
}

export function loanerTimeReasonRequiredException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_TIME_REASON_REQUIRED,
    message: 'A time more than 15 minutes back needs a reason.',
  });
}

export function loanerReturnTimeBeforeHandoverException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_RETURN_TIME_BEFORE_HANDOVER,
    message: 'The return must not be before the handover.',
  });
}

export function loanerTimeOverlapException(from: Date): ConflictException {
  return new ConflictException({
    code: LOANER_TIME_OVERLAP,
    message: 'The time overlaps another loan of this vehicle.',
    bookedFrom: formatLoanerPeriodBound(from),
  });
}

export function loanerChargeAttachmentRequiredException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_CHARGE_ATTACHMENT_REQUIRED,
    message: 'A fine needs the notice as an attachment.',
  });
}

export function loanerChargeAmountRequiredException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_CHARGE_AMOUNT_REQUIRED,
    message: 'Enter an amount for every cost line.',
  });
}

export function loanerChargeNotReturnedException(): ConflictException {
  return new ConflictException({
    code: LOANER_CHARGE_NOT_RETURNED,
    message: 'Costs can be added after the return.',
  });
}

export function loanerFuelSetupMissingException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_FUEL_SETUP_MISSING,
    message: 'Tank size or price per litre is missing.',
  });
}

export function loanerNonTaxableAccountMissingException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_NON_TAXABLE_ACCOUNT_MISSING,
    message: 'No account for non-taxable lines is set in the settings.',
  });
}

export function loanerNonTaxableGroupInvalidException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_NON_TAXABLE_GROUP_INVALID,
    message:
      'Choose an active 0 % revenue group that is not the default fee group.',
  });
}

export function loanerProtocolAlreadySignedException(): ConflictException {
  return new ConflictException({
    code: LOANER_PROTOCOL_ALREADY_SIGNED,
    message: 'This protocol is already signed.',
  });
}

export function loanerProtocolNotSignableException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_PROTOCOL_NOT_SIGNABLE,
    message: 'The protocol can only be signed after the handover or return.',
  });
}

export function loanerDeductibleAckRequiredException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_DEDUCTIBLE_ACK_REQUIRED,
    message: 'The deductible must be acknowledged before signing.',
  });
}

export function loanerSignatureInvalidException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_SIGNATURE_INVALID,
    message: 'The signature image is not a valid PNG.',
  });
}

export function loanerLicenceExpiredException(
  validUntil: string,
): BadRequestException {
  const [year, month, day] = validUntil.split('-');
  return new BadRequestException({
    code: LOANER_LICENCE_EXPIRED,
    message: 'A driving licence has expired.',
    validUntil: `${day}.${month}.${year}`,
  });
}

export function loanerLicenceValidityRequiredException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_LICENCE_VALIDITY_REQUIRED,
    message:
      'Every driver needs a licence expiry date or the choice "no expiry".',
  });
}

export function loanerDriverDetailsRequiredException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_DRIVER_DETAILS_REQUIRED,
    message: 'Every driver other than the customer needs name and address.',
  });
}

export function loanerAbroadCountriesRequiredException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_ABROAD_COUNTRIES_REQUIRED,
    message: 'A trip abroad needs the countries.',
  });
}

export function loanerRateReasonRequiredException(): BadRequestException {
  return new BadRequestException({
    code: LOANER_RATE_REASON_REQUIRED,
    message: 'A reason is required for a free loan.',
  });
}
