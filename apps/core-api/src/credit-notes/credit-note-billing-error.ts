import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InvoiceOrigin, type Prisma } from '@prisma/client';
import type { LineBalance } from './credit-note-allocation.js';
import type { CreateCreditNoteDto } from './dto/credit-note.dto.js';

/**
 * AUT-4541: a credit note on a collective invoice says whether goods came back (or the price was reduced) or the
 * invoice was wrong and the goods stay with the customer. Only then the deliveries can be billed again.
 */
export function assertCreditCause(
  origin: InvoiceOrigin | null,
  dto: Pick<CreateCreditNoteDto, 'billingError' | 'mode'>,
): void {
  const collective = origin === InvoiceOrigin.COLLECTIVE_COUNTER;
  const valid = dto.billingError
    ? collective && dto.mode === 'FULL'
    : !collective || dto.billingError === false;
  if (valid) return;
  throw new UnprocessableEntityException({
    code: 'CREDIT_NOTE_CAUSE_INVALID',
    message: 'Please choose whether goods came back or the invoice was wrong.',
  });
}

const hasMoney = ({ net, tax, gross }: LineBalance): boolean =>
  net.gt(0) || tax.gt(0) || gross.gt(0);

/**
 * A billing error credits the whole rest, or the old and the new invoice would hold the same goods. A free line has no
 * money to credit, so it may be missing.
 */
export function assertWholeRestCredited(
  billingError: boolean,
  draftLines: readonly { originalItemId: string; quantity: Prisma.Decimal }[],
  remaining: ReadonlyMap<string, LineBalance>,
): void {
  if (!billingError) return;
  const credited = new Map(
    draftLines.map((line) => [line.originalItemId, line.quantity]),
  );
  const complete = [...remaining].every(
    ([itemId, balance]) =>
      balance.quantity.lte(0) ||
      !hasMoney(balance) ||
      credited.get(itemId)?.eq(balance.quantity) === true,
  );
  if (complete) return;
  throw new ConflictException({
    code: 'CREDIT_NOTE_BILLING_ERROR_NOT_FULL',
    message:
      'The rest of the invoice has changed. Please discard the draft and create it again.',
  });
}
