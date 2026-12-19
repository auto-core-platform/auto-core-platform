import { UnauthorizedException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';

export type SignatureDispatchTaskClaims = {
  signatureRequestId: string;
  tenantId: string;
};

export type SignedSignatureDispatchTask = SignatureDispatchTaskClaims & {
  signature: string;
};

/** The prefix keeps this signature from being replayed as another task kind. */
function canonicalClaims(claims: SignatureDispatchTaskClaims): string {
  return `signature-dispatch:${claims.signatureRequestId}:${claims.tenantId}`;
}

function hmac(claims: SignatureDispatchTaskClaims, secret: string): Buffer {
  return createHmac('sha256', secret).update(canonicalClaims(claims)).digest();
}

export function signSignatureDispatchTask(
  claims: SignatureDispatchTaskClaims,
  secret: string,
): SignedSignatureDispatchTask {
  return { ...claims, signature: hmac(claims, secret).toString('hex') };
}

export function verifySignatureDispatchTask(
  payload: unknown,
  secret: string,
): SignatureDispatchTaskClaims {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new UnauthorizedException('Invalid signature dispatch task payload');
  }
  const record = payload as Record<string, unknown>;
  const { signatureRequestId, tenantId, signature } = record;
  if (
    Object.keys(record).length !== 3 ||
    typeof signatureRequestId !== 'string' ||
    signatureRequestId.length === 0 ||
    typeof tenantId !== 'string' ||
    tenantId.length === 0 ||
    typeof signature !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(signature)
  ) {
    throw new UnauthorizedException('Invalid signature dispatch task payload');
  }
  const claims = { signatureRequestId, tenantId };
  const expected = hmac(claims, secret);
  const provided = Buffer.from(signature, 'hex');
  if (
    expected.length !== provided.length ||
    !timingSafeEqual(expected, provided)
  ) {
    throw new UnauthorizedException(
      'Invalid signature dispatch task signature',
    );
  }
  return claims;
}
