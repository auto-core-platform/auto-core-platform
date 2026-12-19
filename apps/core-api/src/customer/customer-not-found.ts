import { NotFoundException } from '@nestjs/common';

export const CUSTOMER_NOT_FOUND_CODE = 'CUSTOMER_NOT_FOUND';

/** 404 with a stable code; the message carries no requested ID (the client translates the code). */
export function customerNotFound(): NotFoundException {
  return new NotFoundException({
    code: CUSTOMER_NOT_FOUND_CODE,
    message: 'Customer not found.',
  });
}
