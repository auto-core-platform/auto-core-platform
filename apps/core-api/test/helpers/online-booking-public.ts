import { INestApplication } from '@nestjs/common';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { SystemPrismaService } from '../../src/prisma/system-prisma.service.js';
import { zonedWallClockToUtc } from '../../src/workshop/workshop-planner.time.js';

/** Fetches the challenge at `path` and returns the solved ALTCHA payload. */
export async function solveAltcha(
  app: INestApplication,
  path: string,
): Promise<string> {
  const res = await request(app.getHttpServer()).get(path).expect(200);
  const { challenge, salt, signature, maxnumber } = res.body as {
    challenge: string;
    salt: string;
    signature: string;
    maxnumber: number;
  };
  for (let number = 0; number <= maxnumber; number += 1) {
    if (
      createHash('sha256').update(`${salt}${number}`).digest('hex') ===
      challenge
    ) {
      return Buffer.from(
        JSON.stringify({
          algorithm: 'SHA-256',
          challenge,
          number,
          salt,
          signature,
        }),
      ).toString('base64');
    }
  }
  throw new Error('challenge not solvable');
}

/** The next weekday at least three days ahead, 10:00 Vienna: clears the 24 h lead time. */
export function nextBookableSlot(): Date {
  const day = new Date(Date.now() + 3 * 86_400_000);
  while ([0, 6].includes(day.getUTCDay())) {
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return zonedWallClockToUtc(
    'Europe/Vienna',
    day.getUTCFullYear(),
    day.getUTCMonth() + 1,
    day.getUTCDate(),
    10,
    0,
  );
}

/**
 * The code mail counters are platform-wide and outlive the test tenant. Specs that reuse fixed addresses clear
 * them so a rerun on the same database still gets its mails.
 */
export async function clearCodeMailCounters(
  app: INestApplication,
): Promise<void> {
  await app.get(SystemPrismaService).publicRateLimitCounter.deleteMany({
    where: { scope: { startsWith: 'online-booking-otp:' } },
  });
}
