import { describe, expect, it } from 'vitest';
import { normalizeOpenItemRow } from '../../import/legacy-open-item-import.logic.js';
import type { ImportRowIssue } from '../../import/import.types.js';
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

  it('shifts every document, due and instalment date with today', () => {
    const first = build('2026-12-12');
    const second = build('2026-12-13');
    const days = (iso: string) =>
      Date.parse(`${iso}T00:00:00.000Z`) / 86_400_000;
    second.forEach((item, index) => {
      const before = first[index];
      expect(days(item.doc_date) - days(before.doc_date)).toBe(1);
      if (before.due_date) {
        expect(days(item.due_date!) - days(before.due_date)).toBe(1);
      } else {
        expect(item.due_date).toBeNull();
      }
      item.instalments.forEach((entry, at) => {
        expect(
          days(entry.due_date) - days(before.instalments[at].due_date),
        ).toBe(1);
      });
    });
  });

  it('passes the real import row validation without issues', () => {
    const mapping = Object.fromEntries(
      [
        'external_id',
        'document_external_id',
        'customer_external_id',
        'legal_entity_code',
        'doc_type',
        'doc_no',
        'doc_date',
        'due_date',
        'currency',
        'original_amount',
        'remaining_amount',
        'balance_as_of',
        'instalments',
        'legal_hold',
      ].map((field) => [field, field]),
    );
    const ctx = {
      customerIdByExternalId: new Map(
        Object.entries(customers).map(([key, id]) => [`UIA-${key}`, id]),
      ),
      legalEntities: [{ id: 'le-1', name: 'Demo GmbH' }],
    };
    for (const item of build('2026-12-12')) {
      const issues: ImportRowIssue[] = [];
      const record = {
        ...item,
        document_external_id: '',
        due_date: item.due_date ?? '',
        instalments: JSON.stringify(item.instalments),
        legal_hold: 'false',
        doc_type: item.item_type,
        legal_entity_code: 'Demo GmbH',
      } as unknown as Record<string, string>;
      const row = normalizeOpenItemRow(record, mapping, ctx, issues);
      expect({ key: item.doc_no, issues }).toEqual({
        key: item.doc_no,
        issues: [],
      });
      expect(row?.customer_id).toBe(item.customer_id);
    }
  });
});
