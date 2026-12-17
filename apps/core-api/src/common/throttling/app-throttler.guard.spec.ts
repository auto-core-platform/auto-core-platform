import type { INestApplication } from '@nestjs/common';
import { Controller, Module, Post } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Throttle, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { GlobalExceptionFilter } from '../filters/global-exception.filter.js';
import {
  CONSENT_UNSUBSCRIBE_IP_THROTTLER,
  CONSENT_UNSUBSCRIBE_THROTTLER_OPTIONS,
} from '../../customer-consent/public-customer-consent-unsubscribe.constants.js';
import {
  AppThrottlerGuard,
  RATE_LIMITED_CODE,
  RATE_LIMITED_MESSAGE,
} from './app-throttler.guard.js';

/** Same throttler wiring as the public unsubscribe route: 30 requests per minute and IP. */
@Controller('public/consent-unsubscribe')
class UnsubscribeStubController {
  @Post(':token')
  @Throttle({ [CONSENT_UNSUBSCRIBE_IP_THROTTLER]: { limit: 30, ttl: 60_000 } })
  unsubscribe() {
    return { ok: true };
  }
}

@Module({
  imports: [ThrottlerModule.forRoot([CONSENT_UNSUBSCRIBE_THROTTLER_OPTIONS])],
  controllers: [UnsubscribeStubController],
  providers: [
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
class ThrottleTestModule {}

describe('AppThrottlerGuard (AUT-2620)', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottleTestModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  async function hit(count: number) {
    const responses = [];
    for (let i = 0; i < count; i += 1) {
      responses.push(
        await request(app.getHttpServer()).post(
          '/public/consent-unsubscribe/invalid',
        ),
      );
    }
    return responses;
  }

  it('keeps the limit: requests 1-30 pass, the 31st is 429', async () => {
    const responses = await hit(31);
    expect(responses.slice(0, 30).map((r) => r.status)).toEqual(
      Array(30).fill(201),
    );
    expect(responses[30].status).toBe(429);
  });

  it('answers 429 with Retry-After, RATE_LIMITED and German text without class name', async () => {
    const responses = await hit(33);
    const blocked = responses.slice(30);
    expect(blocked).toHaveLength(3);
    for (const res of blocked) {
      expect(res.status).toBe(429);
      expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(60);
      expect(res.body.code).toBe(RATE_LIMITED_CODE);
      expect(res.body.message).toBe(RATE_LIMITED_MESSAGE);
      expect(JSON.stringify(res.body)).not.toContain('ThrottlerException');
      expect(JSON.stringify(res.body)).not.toContain('HTTP_429');
    }
  });

  it('never leaves a 429 without Retry-After', async () => {
    const responses = await hit(32);
    const tooMany = responses.filter((r) => r.status === 429);
    expect(tooMany.length).toBeGreaterThan(0);
    expect(tooMany.every((r) => r.headers['retry-after'] !== undefined)).toBe(
      true,
    );
  });
});
