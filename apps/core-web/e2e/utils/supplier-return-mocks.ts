import type { components } from '../../src/api/generated/openapi';

type SupplierReturn = components['schemas']['SupplierReturnDto'];
type Line = components['schemas']['SupplierReturnLineDto'];

export function createMockReturnLine(overrides: Partial<Line> = {}): Line {
  return {
    id: 'line-1',
    partNumber: 'BP-1000',
    description: 'Bremsbelagsatz vorne',
    reason: 'DAMAGED',
    quantity: 1,
    approvedQuantity: null,
    shippedQuantity: 0,
    heldQuantity: 1,
    openShippedQuantity: 0,
    restockedQuantity: 0,
    scrappedQuantity: 0,
    restockable: true,
    unitCost: 400,
    deductionPercent: 5,
    expectedAmount: 380,
    settled: false,
    refusalReason: null,
    closedReason: null,
    credits: [],
    ...overrides,
  };
}

export function createMockSupplierReturn(overrides: Partial<SupplierReturn> = {}): SupplierReturn {
  return {
    id: 'return-1',
    returnNumber: 'RS-2026-0001',
    status: 'OPEN',
    source: 'GOODS_RECEIPT',
    vendorId: 'vendor-1',
    vendorName: 'Teilehandel Muster GmbH',
    vendorEmail: 'retouren@example.test',
    purchaseOrderId: null,
    approvalNumber: null,
    note: null,
    sentAt: null,
    sentVia: null,
    portalReference: null,
    returnDeadline: null,
    deadlineState: 'NONE',
    createdAt: new Date().toISOString(),
    expectedAmount: 380,
    creditedAmount: 0,
    lines: [createMockReturnLine()],
    ...overrides,
  };
}
