import type { INestApplication } from '@nestjs/common';
import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Module,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Throttle, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { CustomerConsentService } from '../../customer-consent/customer-consent.service.js';
import { CONSENT_UNSUBSCRIBE_THROTTLER_OPTIONS } from '../../customer-consent/public-customer-consent-unsubscribe.constants.js';
import { PublicCustomerConsentUnsubscribeController } from '../../customer-consent/public-customer-consent-unsubscribe.controller.js';
import { OnlineBookingPublicController } from '../../online-booking/online-booking-public.controller.js';
import { OnlineBookingRequestService } from '../../online-booking/online-booking-request.service.js';
import { ONLINE_BOOKING_THROTTLER_OPTIONS } from '../../online-booking/online-booking.constants.js';
import { ESTIMATE_APPROVAL_THROTTLER_OPTIONS } from '../../workshop/public-estimate-approval/public-estimate-approval.constants.js';
import { PublicEstimateApprovalController } from '../../workshop/public-estimate-approval/public-estimate-approval.controller.js';
import { PublicWithdrawalService } from '../../workshop/distance-contract/public-withdrawal.service.js';
import { PublicEstimateApprovalService } from '../../workshop/public-estimate-approval/public-estimate-approval.service.js';
import { GlobalExceptionFilter } from '../filters/global-exception.filter.js';
import {
  AppThrottlerGuard,
  RATE_LIMITED_CODE,
  RATE_LIMITED_MESSAGE,
} from './app-throttler.guard.js';

const serviceLimit = (code: string, extra: Record<string, unknown> = {}) =>
  new HttpException(
    { code, message: 'Zu viele Anfragen.', ...extra },
    HttpStatus.TOO_MANY_REQUESTS,
  );

@Controller('plain-429')
class PlainTooManyController {
  @Get()
  plain() {
    throw new HttpException('Too Many Requests', HttpStatus.TOO_MANY_REQUESTS);
  }
}

const LONG_BLOCK_THROTTLER = 'long-block';

@Controller('long-block')
class LongBlockController {
  @Get()
  @Throttle({
    [LONG_BLOCK_THROTTLER]: { limit: 1, ttl: 60_000, blockDuration: 600_000 },
  })
  read() {
    return {};
  }
}

@Module({
  imports: [
    ThrottlerModule.forRoot([
      CONSENT_UNSUBSCRIBE_THROTTLER_OPTIONS,
      ONLINE_BOOKING_THROTTLER_OPTIONS,
      ESTIMATE_APPROVAL_THROTTLER_OPTIONS,
      {
        name: LONG_BLOCK_THROTTLER,
        limit: 1,
        ttl: 60_000,
        skipIf: (context) =>
          context.switchToHttp().getRequest<{ url: string }>().url !==
          '/long-block',
      },
    ]),
  ],
  controllers: [
    PublicCustomerConsentUnsubscribeController,
    OnlineBookingPublicController,
    PublicEstimateApprovalController,
    PlainTooManyController,
    LongBlockController,
  ],
  providers: [
    {
      provide: CustomerConsentService,
      useValue: { withdrawMarketingByUnsubscribeToken: jest.fn() },
    },
    {
      provide: OnlineBookingRequestService,
      useValue: {
        submit: jest.fn().mockResolvedValue({}),
        createChallenge: jest.fn().mockResolvedValue({}),
        verify: jest.fn(),
        resendCode: jest.fn(),
      },
    },
    {
      provide: PublicEstimateApprovalService,
      useValue: {
        read: jest.fn().mockResolvedValue({}),
        decide: jest.fn().mockResolvedValue({}),
      },
    },
    { provide: PublicWithdrawalService, useValue: {} },
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
class ThrottleTestModule {}

type Hit = (app: INestApplication) => request.Test;
const server = (app: INestApplication) => app.getHttpServer();

/** Route name, a request for it, requests that pass before the limit trips, and the largest Retry-After. */
const ROUTES: [string, Hit, number, number][] = [
  [
    'consent unsubscribe (30/min)',
    (app) =>
      request(server(app)).post('/public/consent-unsubscribe/invalid-token'),
    30,
    60,
  ],
  [
    'online booking submit (10/h)',
    (app) =>
      request(server(app))
        .post('/public/online-booking/test-slug/requests')
        .send({}),
    10,
    3600,
  ],
  [
    'estimate approval decision (20/min)',
    (app) =>
      request(server(app)).post('/public/estimate-approvals/token-1').send({}),
    20,
    60,
  ],
];

describe('AppThrottlerGuard (AUT-2620)', () => {
  let app: INestApplication;
  let approvals: { decide: jest.Mock };
  let booking: { submit: jest.Mock };

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottleTestModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    approvals = moduleRef.get(PublicEstimateApprovalService);
    booking = moduleRef.get(OnlineBookingRequestService);
  });

  afterEach(async () => {
    await app.close();
  });

  describe.each(ROUTES)('%s', (_name, hit, passes, maxRetryAfter) => {
    it('keeps its limit and answers the next request with 429, Retry-After and RATE_LIMITED', async () => {
      for (let i = 0; i < passes; i += 1) {
        expect((await hit(app)).status).toBeLessThan(400);
      }
      const blocked = await hit(app);
      expect(blocked.status).toBe(429);
      const retryAfter = Number(blocked.headers['retry-after']);
      expect(retryAfter).toBeGreaterThanOrEqual(maxRetryAfter - 5);
      expect(retryAfter).toBeLessThanOrEqual(maxRetryAfter);
      expect(blocked.body.code).toBe(RATE_LIMITED_CODE);
      expect(blocked.body.message).toBe(RATE_LIMITED_MESSAGE);
      expect(JSON.stringify(blocked.body)).not.toContain('ThrottlerException');
      expect(JSON.stringify(blocked.body)).not.toContain('HTTP_429');
    });
  });

  /** Only the clock is fake: HTTP, the guard and the in-memory storage are the real ones. */
  describe('a block ends when calls leave the window (AUT-4943)', () => {
    const LIMIT = 10;
    const start = Date.parse('2026-12-01T08:00:00.000Z');
    const at = (minute: number) => jest.setSystemTime(start + minute * 60_000);
    const submit = () =>
      request(server(app))
        .post('/public/online-booking/test-slug/requests')
        .send({});
    const submitTimes = async (count: number) => {
      const statuses: number[] = [];
      for (let i = 0; i < count; i += 1) {
        statuses.push((await submit()).status);
      }
      return statuses;
    };
    const passed = (statuses: number[]) =>
      statuses.filter((status) => status < 400).length;

    beforeEach(() => {
      jest.useFakeTimers({
        now: start,
        doNotFake: [
          'hrtime',
          'nextTick',
          'performance',
          'queueMicrotask',
          'setImmediate',
          'clearImmediate',
          'setInterval',
          'clearInterval',
          'setTimeout',
          'clearTimeout',
        ],
      });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('frees the caller after the window, not one more window after the blocked call', async () => {
      expect(passed(await submitTimes(LIMIT))).toBe(LIMIT);

      at(59);
      const blocked = await submit();
      expect(blocked.status).toBe(429);
      expect(blocked.headers['retry-after']).toBe('60');

      at(61);
      expect((await submit()).status).toBeLessThan(400);
    });

    it('lets nothing through while over the limit and limits the next window again', async () => {
      await submitTimes(LIMIT);
      for (let minute = 0; minute < 60; minute += 1) {
        at(minute);
        expect(passed(await submitTimes(2))).toBe(0);
      }

      at(61);
      expect(passed(await submitTimes(LIMIT + 5))).toBe(LIMIT);
      at(120);
      expect((await submit()).status).toBe(429);
    });

    it('never lets more than the limit through in any hour when a caller keeps trying', async () => {
      const passedAt: number[] = [];
      for (let minute = 0; minute < 240; minute += 1) {
        at(minute);
        if ((await submit()).status < 400) passedAt.push(minute);
      }

      const mostInOneHour = Math.max(
        ...passedAt.map(
          (from) =>
            passedAt.filter((minute) => minute >= from && minute < from + 60)
              .length,
        ),
      );
      expect(mostInOneHour).toBe(LIMIT);
      expect(passedAt).toHaveLength(LIMIT * 4);
    });

    it('keeps a longer block that a route sets itself', async () => {
      const read = () => request(server(app)).get('/long-block');
      expect((await read()).status).toBe(200);
      expect((await read()).status).toBe(429);

      at(9);
      expect((await read()).status).toBe(429);
      at(11);
      expect((await read()).status).toBe(200);
    });
  });

  describe('429 from services always carries Retry-After', () => {
    it('keeps the estimate approval code and adds the header', async () => {
      approvals.decide.mockRejectedValueOnce(
        serviceLimit('ESTIMATE_APPROVAL_RATE_LIMITED'),
      );
      const res = await request(server(app))
        .post('/public/estimate-approvals/token-2')
        .send({});
      expect(res.status).toBe(429);
      expect(res.body.code).toBe('ESTIMATE_APPROVAL_RATE_LIMITED');
      expect(res.headers['retry-after']).toBe('60');
    });

    it('keeps the online booking code and adds the header', async () => {
      booking.submit.mockRejectedValueOnce(
        serviceLimit('ONLINE_BOOKING_OTP_RESEND_LIMIT'),
      );
      const res = await request(server(app))
        .post('/public/online-booking/test-slug/requests')
        .send({});
      expect(res.status).toBe(429);
      expect(res.headers['retry-after']).toBe('60');
    });

    it('uses retryAfterSeconds from the body when the service gives it', async () => {
      approvals.decide.mockRejectedValueOnce(
        serviceLimit('LANDING_DEMO_RATE_LIMITED', { retryAfterSeconds: 42 }),
      );
      const res = await request(server(app))
        .post('/public/estimate-approvals/token-3')
        .send({});
      expect(res.headers['retry-after']).toBe('42');
    });

    it('adds the header to a plain 429 and names no framework class', async () => {
      const res = await request(server(app)).get('/plain-429');
      expect(res.status).toBe(429);
      expect(res.headers['retry-after']).toBe('60');
      expect(JSON.stringify(res.body)).not.toContain('ThrottlerException');
    });
  });
});
