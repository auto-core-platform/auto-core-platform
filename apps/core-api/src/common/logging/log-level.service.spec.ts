import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest';
import { Logger } from '@nestjs/common';
import { LogLevelService, type AppLogLevel } from './log-level.service.js';

describe('LogLevelService', () => {
  let service: LogLevelService;

  beforeEach(() => {
    delete process.env.LOG_LEVEL;
    service = new LogLevelService();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('boot-time resolution and defaults', () => {
    it('defaults to "log" when LOG_LEVEL is not set', () => {
      expect(service.getDefaultLevel()).toBe('log');
      expect(service.getEffectiveLevel()).toBe('log');
    });

    it('parses valid boot-time LOG_LEVEL environment variable', () => {
      process.env.LOG_LEVEL = 'warn';
      const warnService = new LogLevelService();
      expect(warnService.getDefaultLevel()).toBe('warn');
      expect(warnService.getEffectiveLevel()).toBe('warn');

      process.env.LOG_LEVEL = 'ERROR';
      const errorService = new LogLevelService();
      expect(errorService.getDefaultLevel()).toBe('error');
    });

    it('falls back safely to "log" when LOG_LEVEL is invalid', () => {
      process.env.LOG_LEVEL = 'invalid_level';
      const invalidService = new LogLevelService();
      expect(invalidService.getDefaultLevel()).toBe('log');
      expect(invalidService.getEffectiveLevel()).toBe('log');
    });
  });

  describe('NestJS LogLevel mapping', () => {
    it('maps application levels to appropriate NestJS LogLevel arrays', () => {
      expect(LogLevelService.getNestLogLevels('error')).toEqual(['error', 'fatal']);
      expect(LogLevelService.getNestLogLevels('warn')).toEqual(['error', 'warn', 'fatal']);
      expect(LogLevelService.getNestLogLevels('log')).toEqual(['error', 'warn', 'log', 'fatal']);
      expect(LogLevelService.getNestLogLevels('debug')).toEqual([
        'error',
        'warn',
        'log',
        'debug',
        'fatal',
      ]);
      expect(LogLevelService.getNestLogLevels('verbose')).toEqual([
        'error',
        'warn',
        'log',
        'debug',
        'verbose',
        'fatal',
      ]);
    });
  });

  describe('dynamic runtime overrides and expiration', () => {
    it('sets debug level with duration and returns expiration metadata', () => {
      const startTime = new Date('2026-08-14T12:00:00.000Z');
      vi.useFakeTimers();
      vi.setSystemTime(startTime);

      const result = service.setLogLevel({
        level: 'debug',
        durationMinutes: 45,
        actorId: 'admin-1',
      });

      expect(result.currentLevel).toBe('debug');
      expect(result.defaultLevel).toBe('log');
      expect(result.updatedBy).toBe('admin-1');
      expect(result.expiresAt).toBe('2026-08-14T12:45:00.000Z');
      expect(service.getEffectiveLevel()).toBe('debug');
    });

    it('automatically defaults duration to 30 minutes for debug/verbose if not specified', () => {
      const startTime = new Date('2026-08-14T12:00:00.000Z');
      vi.useFakeTimers();
      vi.setSystemTime(startTime);

      const result = service.setLogLevel({
        level: 'verbose',
        actorId: 'super-admin',
      });

      expect(result.currentLevel).toBe('verbose');
      expect(result.expiresAt).toBe('2026-08-14T12:30:00.000Z');
    });

    it('expires override when duration passes and reverts to default level', () => {
      const startTime = new Date('2026-08-14T12:00:00.000Z');
      vi.useFakeTimers();
      vi.setSystemTime(startTime);

      service.setLogLevel({
        level: 'debug',
        durationMinutes: 10,
        actorId: 'admin-1',
      });
      expect(service.getEffectiveLevel()).toBe('debug');

      // Advance time by 11 minutes
      vi.advanceTimersByTime(11 * 60 * 1000);

      expect(service.getEffectiveLevel()).toBe('log');
      const status = service.getStatus();
      expect(status.currentLevel).toBe('log');
      expect(status.override).toBeUndefined();
    });

    describe('automatic expiry timer', () => {
      const defaultLevels = ['error', 'warn', 'log', 'fatal'];
      let overrideSpy: MockInstance;

      beforeEach(() => {
        vi.useFakeTimers();
        overrideSpy = vi
          .spyOn(Logger, 'overrideLogger')
          .mockImplementation(() => undefined);
      });

      it('reverts the logger at expiresAt without any service call', () => {
        const logSpy = vi
          .spyOn(Logger.prototype, 'log')
          .mockImplementation(() => undefined);

        service.setLogLevel({ level: 'debug', durationMinutes: 10 });
        vi.advanceTimersByTime(10 * 60 * 1000);

        expect(overrideSpy).toHaveBeenLastCalledWith(defaultLevels);
        expect(logSpy).toHaveBeenCalledWith(
          expect.stringContaining('log_level_override_expired'),
        );
      });

      it('reverts even when the wall clock is behind the timer clock', () => {
        service.setLogLevel({ level: 'debug', durationMinutes: 10 });
        vi.setSystemTime(Date.now() - 5);
        vi.advanceTimersByTime(10 * 60 * 1000);

        expect(overrideSpy).toHaveBeenLastCalledWith(defaultLevels);
      });

      it('does not revert before expiresAt', () => {
        service.setLogLevel({ level: 'debug', durationMinutes: 10 });
        vi.advanceTimersByTime(10 * 60 * 1000 - 1);

        expect(overrideSpy).toHaveBeenCalledTimes(1);
      });

      it('a new setLogLevel replaces the old timer', () => {
        service.setLogLevel({ level: 'debug', durationMinutes: 10 });
        vi.advanceTimersByTime(5 * 60 * 1000);
        service.setLogLevel({ level: 'verbose', durationMinutes: 30 });
        expect(vi.getTimerCount()).toBe(1);

        vi.advanceTimersByTime(10 * 60 * 1000);
        expect(service.getEffectiveLevel()).toBe('verbose');
        expect(overrideSpy).toHaveBeenLastCalledWith(
          LogLevelService.getNestLogLevels('verbose'),
        );
      });

      it('an old timer does not reset a newer override without duration', () => {
        service.setLogLevel({ level: 'debug', durationMinutes: 10 });
        service.setLogLevel({ level: 'warn' });
        expect(vi.getTimerCount()).toBe(0);
        vi.advanceTimersByTime(60 * 60 * 1000);

        expect(service.getEffectiveLevel()).toBe('warn');
        expect(overrideSpy).toHaveBeenLastCalledWith(
          LogLevelService.getNestLogLevels('warn'),
        );
      });

      it('starts no timer for an override without duration', () => {
        service.setLogLevel({ level: 'warn' });
        expect(vi.getTimerCount()).toBe(0);
      });

      it('unrefs the timer', () => {
        const unref = vi.fn();
        const realSetTimeout = global.setTimeout;
        vi
          .spyOn(global, 'setTimeout')
          .mockImplementation(((fn: () => void, ms?: number) => {
            const timer = realSetTimeout(fn, ms);
            timer.unref = unref as never;
            return timer;
          }));

        service.setLogLevel({ level: 'debug', durationMinutes: 10 });
        expect(unref).toHaveBeenCalledTimes(1);
      });

      it.each([
        ['resetLogLevel', (svc: LogLevelService) => svc.resetLogLevel()],
        ['onModuleDestroy', (svc: LogLevelService) => svc.onModuleDestroy()],
      ])('%s clears the timer', (_name, clear) => {
        service.setLogLevel({ level: 'debug', durationMinutes: 10 });
        clear(service);
        expect(vi.getTimerCount()).toBe(0);
      });
    });

    it('resets log level override manually', () => {
      service.setLogLevel({
        level: 'warn',
        actorId: 'admin-1',
      });
      expect(service.getEffectiveLevel()).toBe('warn');

      service.resetLogLevel('admin-1');
      expect(service.getEffectiveLevel()).toBe('log');
    });

    it('emits structured telemetry log on level change', () => {
      const loggerSpy = vi
        .spyOn((service as any).logger, 'log')
        .mockImplementation(() => undefined);

      service.setLogLevel({
        level: 'debug',
        durationMinutes: 15,
        actorId: 'admin-99',
      });

      expect(loggerSpy).toHaveBeenCalledTimes(1);
      const logged = JSON.parse(String(loggerSpy.mock.calls[0][0]));
      expect(logged).toEqual(
        expect.objectContaining({
          type: 'log_level_changed',
          previousLevel: 'log',
          newLevel: 'debug',
          actorId: 'admin-99',
        }),
      );
      expect(logged.expiresAt).toBeDefined();
    });
  });
});
