import {
  assertUnambiguousAddLinePayload,
  getOriginatingAgentId,
  isPlainRecord,
  isWorkshopOrderLineAction,
  readExecutionSiteId,
  resolveWorkshopOrderId,
} from './agent-proposal-payload.js';

describe('agent-proposal payload helpers', () => {
  describe('isPlainRecord', () => {
    it('accepts plain objects only', () => {
      expect(isPlainRecord({ a: 1 })).toBe(true);
      expect(isPlainRecord(null)).toBe(false);
      expect(isPlainRecord([])).toBe(false);
      expect(isPlainRecord('text')).toBe(false);
      expect(isPlainRecord(undefined)).toBe(false);
    });
  });

  describe('isWorkshopOrderLineAction', () => {
    it('matches add_line and propose_line only', () => {
      expect(isWorkshopOrderLineAction('workshop_order.add_line')).toBe(true);
      expect(isWorkshopOrderLineAction('workshop_order.propose_line')).toBe(
        true,
      );
      expect(isWorkshopOrderLineAction('workshop_order.create')).toBe(false);
    });
  });

  describe('resolveWorkshopOrderId', () => {
    it('reads the first non-empty order key for line actions', () => {
      expect(
        resolveWorkshopOrderId('workshop_order.add_line', {
          order_id: '',
          orderId: 'wo-2',
        }),
      ).toBe('wo-2');
      expect(
        resolveWorkshopOrderId('workshop_order.propose_line', {
          workshop_order_id: 'wo-3',
        }),
      ).toBe('wo-3');
    });

    it('ignores empty and non-string values', () => {
      expect(
        resolveWorkshopOrderId('workshop_order.add_line', {
          order_id: '',
          orderId: 42,
        }),
      ).toBeNull();
    });

    it('returns null for actions that do not reference a workshop order', () => {
      expect(
        resolveWorkshopOrderId('customer.update', { order_id: 'wo-1' }),
      ).toBeNull();
    });
  });

  describe('getOriginatingAgentId', () => {
    it('prefers agent_id and falls back to agentId', () => {
      expect(getOriginatingAgentId({ agent_id: 'a-1', agentId: 'a-2' })).toBe(
        'a-1',
      );
      expect(getOriginatingAgentId({ agentId: 'a-2' })).toBe('a-2');
    });

    it('returns undefined for missing, empty or non-object payloads', () => {
      expect(getOriginatingAgentId({ agent_id: '' })).toBeUndefined();
      expect(getOriginatingAgentId(['a-1'])).toBeUndefined();
      expect(getOriginatingAgentId(null)).toBeUndefined();
    });
  });

  describe('readExecutionSiteId', () => {
    it('reads the simulated site from the preview execution context', () => {
      expect(
        readExecutionSiteId({ execution_context: { site_id: 'site-9' } }),
      ).toBe('site-9');
    });

    it('returns undefined when the preview has no usable site', () => {
      expect(readExecutionSiteId(null)).toBeUndefined();
      expect(readExecutionSiteId(['site-9'])).toBeUndefined();
      expect(
        readExecutionSiteId({ execution_context: ['site-9'] }),
      ).toBeUndefined();
      expect(
        readExecutionSiteId({ execution_context: { site_id: 9 } }),
      ).toBeUndefined();
    });
  });

  describe('assertUnambiguousAddLinePayload', () => {
    const line = (extra: Record<string, unknown>) => ({
      type: 'PART',
      description: 'x',
      quantity: 1,
      ...extra,
    });

    it('rejects conflicting price aliases (unit_price vs unit_price_cents)', () => {
      expect(() =>
        assertUnambiguousAddLinePayload({
          order_id: 'A',
          line_item: line({ unit_price: 1, unit_price_cents: 5000000 }),
        }),
      ).toThrow('conflicting unit price fields');
    });

    it('accepts price aliases that agree within 0.01 EUR', () => {
      expect(() =>
        assertUnambiguousAddLinePayload({
          order_id: 'A',
          line_item: line({ unit_price: 12.5, unit_price_cents: 1250 }),
        }),
      ).not.toThrow();
    });

    it('rejects conflicting order aliases (order_id vs workshop_order_id)', () => {
      expect(() =>
        assertUnambiguousAddLinePayload({
          order_id: 'A',
          workshop_order_id: 'B',
          line_item: line({ unit_price: 1 }),
        }),
      ).toThrow('conflicting workshop order ids');
    });

    it('accepts identical order aliases', () => {
      expect(() =>
        assertUnambiguousAddLinePayload({
          order_id: 'A',
          workshop_order_id: 'A',
          unit_price: 1,
        }),
      ).not.toThrow();
    });

    it('rejects an amount-only payload the executor would write as price 0', () => {
      expect(() =>
        assertUnambiguousAddLinePayload({ order_id: 'A', amount_eur: 50 }),
      ).toThrow('unit_price or unit_price_cents');
      expect(() =>
        assertUnambiguousAddLinePayload({
          order_id: 'A',
          line_item: line({ unitPriceCents: 5000 }),
        }),
      ).toThrow('unit_price or unit_price_cents');
    });

    it('rejects an order id the executor does not read', () => {
      expect(() =>
        assertUnambiguousAddLinePayload({ orderId: 'A', unit_price: 1 }),
      ).toThrow('workshop_order_id or order_id');
    });

    it('accepts a payload without any price', () => {
      expect(() =>
        assertUnambiguousAddLinePayload({ order_id: 'A' }),
      ).not.toThrow();
    });
  });

  it('resolves the target order with executor priority (workshop_order_id first)', () => {
    expect(
      resolveWorkshopOrderId('workshop_order.add_line', {
        workshop_order_id: 'B',
        order_id: 'A',
      }),
    ).toBe('B');
  });
});
