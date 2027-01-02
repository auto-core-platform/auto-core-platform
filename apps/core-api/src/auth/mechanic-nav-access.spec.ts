import { describe, expect, it } from 'vitest';
import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { GUARDS_METADATA } from '@nestjs/common/constants.js';
import { MECHANIC_ACCESSIBLE_KEY } from '../common/decorators/mechanic-accessible.decorator.js';
import { HrController } from '../hr/hr.controller.js';
import { MechanicController } from '../mechanic/mechanic.controller.js';
import { PushController } from '../push/push.controller.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { TyreStorageController } from '../tyre-storage/tyre-storage.controller.js';

type Handler = { controller: { prototype: object }; method: string };

/**
 * AUT-2089: read endpoints each `MechanicPhoneNav` entry loads, keyed by the nav entry id.
 * Mirrors JwtAuthGuard.hasMechanicRouteAuthorization: a route is open to mechanic-mode (TECH) sessions
 * when it is @MechanicAccessible() or sits behind the PermissionGuard.
 */
const NAV_ENDPOINTS: Record<string, Handler[]> = {
  'my-tasks': [{ controller: MechanicController, method: 'getQueue' }],
  punch: [
    { controller: HrController, method: 'clock' },
    // AUT-3021: "Meine Zeiten", linked from the punch sheet.
    { controller: HrController, method: 'me' },
    { controller: HrController, method: 'myAttendance' },
    { controller: HrController, method: 'myAttendanceDayTotals' },
  ],
  'tyre-prepare': [{ controller: TyreStorageController, method: 'prepareList' }],
  'tyre-storage': [
    { controller: TyreStorageController, method: 'search' },
    { controller: TyreStorageController, method: 'findOne' },
    { controller: TyreStorageController, method: 'racks' },
    { controller: TyreStorageController, method: 'checkIn' },
    { controller: TyreStorageController, method: 'checkOut' },
    { controller: TyreStorageController, method: 'move' },
  ],
};

function isOpenToMechanics({ controller, method }: Handler): boolean {
  const handler = (controller.prototype as Record<string, () => unknown>)[method];
  const guards = [
    ...((Reflect.getMetadata(GUARDS_METADATA, controller) as unknown[]) ?? []),
    ...((Reflect.getMetadata(GUARDS_METADATA, handler) as unknown[]) ?? []),
  ];
  return (
    guards.includes(PermissionGuard) ||
    Reflect.getMetadata(MECHANIC_ACCESSIBLE_KEY, handler) === true ||
    Reflect.getMetadata(MECHANIC_ACCESSIBLE_KEY, controller) === true
  );
}

describe('mechanic navigation endpoints are open to mechanic-mode sessions (AUT-2089)', () => {
  it('covers every entry id of MechanicPhoneNav', () => {
    const source = readFileSync(
      new URL('../../../core-web/src/components/navigation/MechanicPhoneNav.tsx', import.meta.url),
      'utf8',
    );
    const ids = [...source.matchAll(/\bid: '([a-z-]+)'/g)]
      .map((match) => match[1])
      .filter((id) => id !== 'search');
    expect(ids.sort()).toEqual(Object.keys(NAV_ENDPOINTS).sort());
  });

  it.each(Object.entries(NAV_ENDPOINTS))('nav entry %s loads without 403', (_id, handlers) => {
    for (const handler of handlers) {
      expect([handler.method, isOpenToMechanics(handler)]).toEqual([handler.method, true]);
    }
  });
});

describe('mechanic notifications endpoints are open to mechanic-mode sessions (AUT-2212)', () => {
  it.each(['listDevices', 'registerDevice', 'revokeDevice', 'getPreferences', 'updatePreferences', 'sendTest'])(
    'push endpoint %s loads without 403',
    (method) => {
      expect([method, isOpenToMechanics({ controller: PushController, method })]).toEqual([method, true]);
    },
  );
});
