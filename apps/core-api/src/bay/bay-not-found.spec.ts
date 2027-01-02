import { describe, expect, it } from 'vitest';
import { bayNotFound } from './bay-not-found.js';

describe('bayNotFound', () => {
  it('is a 404 with BAY_NOT_FOUND and no requested value', () => {
    const error = bayNotFound();
    expect(error.getStatus()).toBe(404);
    const body = error.getResponse() as { code: string; message: string };
    expect(body.code).toBe('BAY_NOT_FOUND');
    expect(body.message).not.toMatch(/ID|\d/);
  });
});
