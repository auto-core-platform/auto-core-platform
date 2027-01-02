import { describe, expect, it, vi } from 'vitest';
import { AppModule } from './app.module.js';

describe('AppModule middleware routing', () => {
  it('registers tenant context middleware with an Express 5-compatible wildcard path', () => {
    const forRoutes = vi.fn();
    const apply = vi.fn().mockReturnValue({ forRoutes });
    const consumer = { apply };

    new AppModule().configure(consumer);

    expect(forRoutes).toHaveBeenCalledWith('{*path}');
  });
});
