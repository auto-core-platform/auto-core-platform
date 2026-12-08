import { LegacyOpenItemService } from './legacy-open-item.service.js';

describe('LegacyOpenItemService docNo filter', () => {
  it('limits rows, count and totals to the document number of the current snapshot', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      legacyDocument: {
        findMany,
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
        aggregate: jest.fn().mockResolvedValue({ _sum: {} }),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      customer: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new LegacyOpenItemService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-a'),
      } as never,
    );

    await service.list({ docNo: 'RE-A-1001' }, { page: 1, pageSize: 50 });

    expect(findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-a',
      doc_type: 'OPEN_ITEM',
      superseded_by_run_id: null,
      doc_no: 'RE-A-1001',
    });
    expect(prisma.legacyDocument.count.mock.calls[0][0].where.doc_no).toBe(
      'RE-A-1001',
    );
    // The customer options keep covering the whole snapshot.
    const optionWheres = prisma.legacyDocument.groupBy.mock.calls.map(
      ([args]) => args.where,
    );
    expect(optionWheres.some((w) => !('doc_no' in w))).toBe(true);
  });
});
