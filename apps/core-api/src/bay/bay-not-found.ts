import { NotFoundException } from '@nestjs/common';

export const BAY_NOT_FOUND_CODE = 'BAY_NOT_FOUND';

/** 404 with a stable code; the message carries no requested ID (the client translates the code). */
export function bayNotFound(): NotFoundException {
  return new NotFoundException({
    code: BAY_NOT_FOUND_CODE,
    message: 'Bay not found.',
  });
}
