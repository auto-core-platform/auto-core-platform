import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { VENDOR_BANK_ERROR_CODES } from './vendor-bank.js';

export type VendorBankConfirmationInput = {
  contactName: string;
  /** Calendar day of the phone call, YYYY-MM-DD. */
  confirmedOn: string;
};

export type IbanChange = {
  bank_confirmation_id: string | null;
  /** The confirmation row to store together with the change. */
  confirmation?: {
    id: string;
    contact_name: string;
    confirmed_on: Date;
    actor_user_id: string | null;
  };
};

/** Today in the workshop's time zone as YYYY-MM-DD. */
function today(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Vienna',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function isValidCallDay(value: string, now: Date): boolean {
  const day = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(day.getTime()) &&
    day.toISOString().startsWith(value) &&
    value <= today(now)
  );
}

function confirmationRequired(): BadRequestException {
  return new BadRequestException({
    code: VENDOR_BANK_ERROR_CODES.CONFIRMATION_REQUIRED,
    message: 'Changing an IBAN needs a phone confirmation with name and date.',
  });
}

/**
 * What an IBAN change writes besides the value (AUT-3702). Replacing or clearing a stored IBAN needs the phone
 * confirmation; the first IBAN does not. Returns null when the IBAN stays as it is.
 */
export function ibanChangeColumns(
  storedIban: string | null,
  nextIban: string | null | undefined,
  confirmation: VendorBankConfirmationInput | undefined,
  actorUid: string | null,
  now: Date = new Date(),
): IbanChange | null {
  if (nextIban === undefined || nextIban === storedIban) return null;
  if (storedIban === null) return { bank_confirmation_id: null };
  const contactName = confirmation?.contactName.trim();
  if (!contactName || !isValidCallDay(confirmation!.confirmedOn, now)) {
    throw confirmationRequired();
  }
  const id = randomUUID();
  return {
    bank_confirmation_id: id,
    confirmation: {
      id,
      contact_name: contactName,
      confirmed_on: new Date(`${confirmation!.confirmedOn}T00:00:00Z`),
      actor_user_id: actorUid,
    },
  };
}
