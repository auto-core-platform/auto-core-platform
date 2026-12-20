import { InternalServerErrorException } from '@nestjs/common';
import { createHmac } from 'node:crypto';

export function readIbanHmacSecret(): string {
  const secret = process.env.BANK_RECONCILIATION_IBAN_HMAC_SECRET?.trim();
  if (!secret) {
    throw new InternalServerErrorException(
      'BANK_RECONCILIATION_IBAN_HMAC_SECRET is required.',
    );
  }
  return secret;
}

export function computeIbanFingerprint(
  tenantId: string,
  normalizedIban: string,
  secret: string,
): string {
  return createHmac('sha256', secret)
    .update(`${tenantId}:${normalizedIban}`)
    .digest('hex');
}
