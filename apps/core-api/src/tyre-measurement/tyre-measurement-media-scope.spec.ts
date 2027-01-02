import { describe, expect, it } from 'vitest';
import { WorkshopMediaPurpose } from '@prisma/client';
import {
  isOrderTyreGeneralMedia,
  orderTyreMediaScope,
  orderTyreMediaStorageKeyPrefix,
} from './tyre-measurement-media-scope.js';

const tenantId = '11111111-1111-4111-8111-111111111111';
const orderId = '22222222-2222-4222-8222-222222222222';
const tyreStorageKey = `${orderTyreMediaStorageKeyPrefix(tenantId, orderId)}33333333-3333-4333-8333-333333333333.jpg`;

const tyrePhoto = {
  purpose: WorkshopMediaPurpose.GENERAL,
  check_in_id: null,
  workshop_task_id: null,
  storage_key: tyreStorageKey,
};

describe('isOrderTyreGeneralMedia', () => {
  it('accepts a GENERAL order photo stored under the tyre-measurements prefix', () => {
    expect(isOrderTyreGeneralMedia(tyrePhoto, tenantId, orderId)).toBe(true);
  });

  it('rejects a GENERAL task photo on the same order', () => {
    expect(
      isOrderTyreGeneralMedia(
        {
          ...tyrePhoto,
          workshop_task_id: '44444444-4444-4444-8444-444444444444',
        },
        tenantId,
        orderId,
      ),
    ).toBe(false);
  });

  it('rejects a GENERAL check-in photo on the same order', () => {
    expect(
      isOrderTyreGeneralMedia(
        { ...tyrePhoto, check_in_id: '55555555-5555-4555-8555-555555555555' },
        tenantId,
        orderId,
      ),
    ).toBe(false);
  });

  it('rejects a GENERAL row stored outside the tyre-measurements prefix', () => {
    expect(
      isOrderTyreGeneralMedia(
        {
          ...tyrePhoto,
          storage_key: `tenants/${tenantId}/orders/${orderId}/misc/photo.jpg`,
        },
        tenantId,
        orderId,
      ),
    ).toBe(false);
  });

  it('rejects a GENERAL row stored under another order prefix', () => {
    expect(
      isOrderTyreGeneralMedia(
        {
          ...tyrePhoto,
          storage_key: `${orderTyreMediaStorageKeyPrefix(
            tenantId,
            '66666666-6666-4666-8666-666666666666',
          )}photo.jpg`,
        },
        tenantId,
        orderId,
      ),
    ).toBe(false);
  });

  it('rejects a CHECK_IN purpose row', () => {
    expect(
      isOrderTyreGeneralMedia(
        { ...tyrePhoto, purpose: WorkshopMediaPurpose.CHECK_IN },
        tenantId,
        orderId,
      ),
    ).toBe(false);
  });
});

describe('orderTyreMediaScope', () => {
  it('keeps its GENERAL branch in sync with isOrderTyreGeneralMedia', () => {
    const scope = orderTyreMediaScope(tenantId, orderId);

    expect(scope.OR?.[0]).toEqual({
      purpose: WorkshopMediaPurpose.GENERAL,
      check_in_id: null,
      workshop_task_id: null,
      storage_key: {
        startsWith: orderTyreMediaStorageKeyPrefix(tenantId, orderId),
      },
    });
  });
});
