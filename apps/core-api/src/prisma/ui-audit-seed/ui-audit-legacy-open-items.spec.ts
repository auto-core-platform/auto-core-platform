import {
  UI_AUDIT_OPEN_ITEM_SPECS,
  UI_AUDIT_PAGED_ITEM_COUNT,
  buildUiAuditOpenItems,
} from './ui-audit-legacy-open-items.js';

describe('UI audit legacy open items (AUT-1370)', () => {
  const customers = {
    huber: 'c-huber',
    gruber: 'c-gruber',
    wagner: 'c-wagner',
    bau: 'c-bau',
    moser: 'c-moser',
  };
  const build = (today: string) =>
    buildUiAuditOpenItems(
      UI_AUDIT_OPEN_ITEM_SPECS,
      { customers, legalEntityId: 'le-1', legalEntityName: 'Demo GmbH' },
      '2026-12-09',
      today,
    );

  it('covers overdue, not due, negative, no due date, instalments, zero and a paged customer', () => {
    const items = build('2026-12-12');
    const today = '2026-12-12';
    expect(
      items.some(
        (i) =>
          i.due_date && i.due_date < today && Number(i.remaining_amount) > 0,
      ),
    ).toBe(true);
    expect(items.some((i) => i.due_date && i.due_date > today)).toBe(true);
    expect(items.some((i) => Number(i.remaining_amount) < 0)).toBe(true);
    expect(items.some((i) => i.due_date === null)).toBe(true);
    expect(items.some((i) => i.instalments.length > 1)).toBe(true);
    expect(items.some((i) => Number(i.remaining_amount) === 0)).toBe(true);
    expect(items.filter((i) => i.customer_id === 'c-moser')).toHaveLength(
      UI_AUDIT_PAGED_ITEM_COUNT,
    );
    expect(UI_AUDIT_PAGED_ITEM_COUNT).toBeGreaterThan(50);
  });

  it('uses unique external ids and never dates a document after the snapshot date', () => {
    const items = build('2026-12-12');
    expect(new Set(items.map((i) => i.external_id)).size).toBe(items.length);
    expect(items.every((i) => i.doc_date <= '2026-12-09')).toBe(true);
  });

  it('shifts all dates with today', () => {
    const a = build('2026-12-12')[0];
    const b = build('2026-12-13')[0];
    expect(b.doc_date > a.doc_date).toBe(true);
  });
});
