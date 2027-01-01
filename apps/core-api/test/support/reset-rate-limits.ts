import type { INestApplication } from '@nestjs/common';
import { getStorageToken, ThrottlerStorageService } from '@nestjs/throttler';

/**
 * Forgets all hits and blocks, so a long spec stays under the per-IP limits of the public routes.
 * The storage has no reset method and its `storage` map holds only a part of the state; the shutdown hook
 * clears everything, and the next request starts the storage again.
 */
export function resetRateLimits(app: INestApplication): void {
  app.get<ThrottlerStorageService>(getStorageToken()).onApplicationShutdown();
}
