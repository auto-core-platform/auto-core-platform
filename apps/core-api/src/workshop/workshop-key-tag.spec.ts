import { describe, expect, it, vi } from 'vitest';
import { syncKeyTagToOrder } from './workshop-key-tag.js';

const SCOPE = { tenantId: 't-1', siteId: 's-1', orderId: 'wo-1' };

function build(draftTag: string | null) {
  const updateMany = vi.fn(async () => ({ count: 1 }));
  const findFirst = vi.fn(async () =>
    draftTag === null ? null : { key_tag: draftTag },
  );
  const tx = {
    $queryRaw: vi.fn(async () => [{ id: 'wo-1' }]),
    workshopCheckIn: { findFirst },
    workshopOrder: { updateMany },
  } as any;
  return { tx, updateMany, findFirst };
}

describe('syncKeyTagToOrder (AUT-4041)', () => {
  it('writes a changed tag to the order of this tenant and site', async () => {
    const { tx, updateMany, findFirst } = build('');

    await syncKeyTagToOrder(tx, SCOPE, ' 12 ');

    expect(findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 't-1', workshop_order_id: 'wo-1' },
      select: { key_tag: true },
    });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'wo-1', tenant_id: 't-1', site_id: 's-1' },
      data: { key_tag: '12' },
    });
  });

  it('clears the tag of the order when the Annahme empties it', async () => {
    const { tx, updateMany } = build('12');

    await syncKeyTagToOrder(tx, SCOPE, '');

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { key_tag: null } }),
    );
  });

  it.each([
    ['an unchanged tag', '12', '12'],
    ['a save without the field', '12', undefined],
    ['a missing draft', null, '12'],
  ])('leaves the order alone for %s', async (_case, draftTag, next) => {
    const { tx, updateMany } = build(draftTag);

    await syncKeyTagToOrder(tx, SCOPE, next);

    expect(updateMany).not.toHaveBeenCalled();
  });
});
