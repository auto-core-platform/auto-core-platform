import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'reflect-metadata';
import { request as expressRequest } from 'express';
import type { Request } from 'express';
import { MECHANIC_ACCESSIBLE_KEY } from '../common/decorators/mechanic-accessible.decorator.js';
import { TyrePrepareService } from './tyre-prepare.service.js';
import { TyreSetCursorListService } from './tyre-set-cursor-list.service.js';
import type { TyreDisposalService } from './tyre-disposal.service.js';
import type { TyreSetMechanicService } from './tyre-set-mechanic.service.js';
import type { TyreSwapReminderService } from './tyre-swap-reminder.service.js';
import type { TyreSetElsewhereService } from './tyre-set-elsewhere.service.js';
import { TyreStorageController } from './tyre-storage.controller.js';
import { TyreSetResolveService } from './tyre-set-resolve.service.js';
import { TyreStorageService } from './tyre-storage.service.js';
import type { TyreSwapService } from './tyre-swap.service.js';

describe('TyreStorageController mechanic access', () => {
  it.each([
    'findOne',
    'inspect',
    'resolve',
    'prepareList',
    'tickPreparation',
    'untickPreparation',
    'byVehicle',
    'search',
    'racks',
    'binOccupancy',
    'checkIn',
    'checkOut',
    'move',
  ] as const)('permits mechanics to %s', (method) => {
    expect(
      Reflect.getMetadata(MECHANIC_ACCESSIBLE_KEY, TyreStorageController.prototype[method]),
    ).toBe(true);
  });

  it.each(['create', 'update', 'remove', 'dispose', 'getDisposal', 'completeDisposal', 'objectDisposal', 'revertDisposal', 'uploadDocument', 'updateSettings', 'list'] as const)(
    'keeps %s restricted to office sessions',
    (method) => {
      expect(
        Reflect.getMetadata(MECHANIC_ACCESSIBLE_KEY, TyreStorageController.prototype[method]),
      ).toBeUndefined();
      expect(Reflect.getMetadata(MECHANIC_ACCESSIBLE_KEY, TyreStorageController)).toBeUndefined();
    },
  );
});

describe('TyreStorageController exportDueForSwap (AUT-1121)', () => {
  const exportDueForSwapCsv = vi.fn().mockResolvedValue('csv');
  const controller = new TyreStorageController(
    { exportDueForSwapCsv } as unknown as TyreStorageService,
    {} as unknown as TyreSetCursorListService,
    {} as unknown as TyreSetResolveService,
    {} as unknown as TyrePrepareService,
    {} as unknown as TyreSwapReminderService,
    {} as unknown as TyreDisposalService,
    {} as unknown as TyreSwapService,
    {} as unknown as TyreSetMechanicService,
    {} as unknown as TyreSetElsewhereService,
  );

  function requestWithLanguage(acceptLanguage?: string): Request {
    const req = Object.create(expressRequest) as Request;
    req.headers =
      acceptLanguage === undefined ? {} : { 'accept-language': acceptLanguage };
    return req;
  }

  beforeEach(() => {
    exportDueForSwapCsv.mockClear();
  });

  it.each([
    ['de-AT,de;q=0.9,en;q=0.8', 'de'],
    ['en-US,en;q=0.9', 'en'],
    [undefined, undefined],
    ['*', undefined],
    ['fr', undefined],
  ] as const)(
    'maps Accept-Language %j to locale %j',
    async (header, expected) => {
      await controller.exportDueForSwap(requestWithLanguage(header));

      expect(exportDueForSwapCsv).toHaveBeenCalledWith(expected);
    },
  );
});
