import { describe, expect, it, vi } from 'vitest';
import { resolveAuditEntityLabels } from './audit-entity-label.resolver.js';
import { AuditQueryBuilder } from './audit-query.builder.js';

const key = (type: string, id: string) => AuditQueryBuilder.entityKey(type, id);

const task = (id: string, title: string, order: string) => ({
  id,
  title,
  workshop_order: { order_number: order },
});

function makePrisma() {
  return {
    workshopTask: { findMany: vi.fn().mockResolvedValue([]) },
    workshopTaskLineItem: { findMany: vi.fn().mockResolvedValue([]) },
    laborEntry: { findMany: vi.fn().mockResolvedValue([]) },
    creditNote: { findMany: vi.fn().mockResolvedValue([]) },
  };
}

describe('resolveAuditEntityLabels (AUT-2656)', () => {
  it('batches one tenant- and site-scoped query per type and labels task, line and labor entry', async () => {
    const prisma = makePrisma();
    prisma.workshopTask.findMany.mockResolvedValue([
      task('t1', ' Bremsen prüfen ', 'WO-2026-0101'),
    ]);
    prisma.workshopTaskLineItem.findMany.mockResolvedValue([
      { id: 'l1', description: 'Bremsscheibe vorne' },
    ]);
    prisma.laborEntry.findMany.mockResolvedValue([
      { id: 'e1', workshop_task: task('t1', 'Bremsen prüfen', 'WO-2026-0101') },
    ]);

    const labels = await resolveAuditEntityLabels(
      prisma as never,
      'tenant-1',
      ['site-1'],
      [
        { entity_type: 'WorkshopTask', entity_id: 't1', entity_label: null },
        { entity_type: 'WorkshopTask', entity_id: 't1', entity_label: null },
        {
          entity_type: 'WorkshopTaskLineItem',
          entity_id: 'l1',
          entity_label: null,
        },
        { entity_type: 'LaborEntry', entity_id: 'e1', entity_label: null },
        {
          entity_type: 'LaborEntryCorrection',
          entity_id: 'e1',
          entity_label: null,
        },
      ],
    );

    expect(labels.get(key('WorkshopTask', 't1'))).toBe(
      'Bremsen prüfen · WO-2026-0101',
    );
    expect(labels.get(key('WorkshopTaskLineItem', 'l1'))).toBe(
      'Bremsscheibe vorne',
    );
    expect(labels.get(key('LaborEntry', 'e1'))).toBe(
      'Bremsen prüfen · WO-2026-0101',
    );
    expect(labels.get(key('LaborEntryCorrection', 'e1'))).toBe(
      'Bremsen prüfen · WO-2026-0101',
    );
    expect(prisma.workshopTask.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.workshopTask.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          id: { in: ['t1'] },
          workshop_order: { site_id: { in: ['site-1'] } },
        },
      }),
    );
    expect(prisma.laborEntry.findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
    });
  });

  it('never queries for rows that carry a stored label or have no resolvable type', async () => {
    const prisma = makePrisma();

    const labels = await resolveAuditEntityLabels(
      prisma as never,
      'tenant-1',
      [],
      [
        {
          entity_type: 'WorkshopTask',
          entity_id: 't1',
          entity_label: 'stored',
        },
        { entity_type: 'FinanceSettings', entity_id: 'f1', entity_label: null },
      ],
    );

    expect(labels.size).toBe(0);
    expect(prisma.workshopTask.findMany).not.toHaveBeenCalled();
    expect(prisma.workshopTaskLineItem.findMany).not.toHaveBeenCalled();
    expect(prisma.laborEntry.findMany).not.toHaveBeenCalled();
  });

  it('labels an unnumbered draft row with the credit note number, in authorized sites only (AUT-4412)', async () => {
    const prisma = makePrisma();
    prisma.creditNote.findMany.mockResolvedValue([
      { id: 'c1', credit_number: 'GS-2026-0003' },
      { id: 'c2', credit_number: null },
    ]);

    const labels = await resolveAuditEntityLabels(
      prisma as never,
      'tenant-1',
      ['site-1'],
      [
        { entity_type: 'CreditNote', entity_id: 'c1', entity_label: null },
        { entity_type: 'CreditNote', entity_id: 'c2', entity_label: null },
      ],
    );

    expect(labels.get(key('CreditNote', 'c1'))).toBe('GS-2026-0003');
    expect(labels.has(key('CreditNote', 'c2'))).toBe(false);
    expect(prisma.creditNote.findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        id: { in: ['c1', 'c2'] },
        site_id: { in: ['site-1'] },
      },
      select: { id: true, credit_number: true },
    });
  });

  it('gives no label for records the scoped query does not return (other tenant, other site, deleted)', async () => {
    const prisma = makePrisma();

    const labels = await resolveAuditEntityLabels(
      prisma as never,
      'tenant-1',
      ['site-1'],
      [
        {
          entity_type: 'WorkshopTask',
          entity_id: 'foreign',
          entity_label: null,
        },
      ],
    );

    expect(labels.size).toBe(0);
  });
});
