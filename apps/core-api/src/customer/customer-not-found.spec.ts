import { describe, expect, it } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { customerNotFound } from './customer-not-found.js';

describe('customerNotFound', () => {
  it('is a 404 with code CUSTOMER_NOT_FOUND and no requested ID in the message', () => {
    const error = customerNotFound();
    expect(error).toBeInstanceOf(NotFoundException);
    const body = error.getResponse() as { code: string; message: string };
    expect(body.code).toBe('CUSTOMER_NOT_FOUND');
    expect(body.message).not.toMatch(/[0-9a-f]{8}-|\bID\b/i);
  });
});
