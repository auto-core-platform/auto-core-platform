import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  ApproveStockTransferLineDto,
  CreateStockTransferLineDto,
  ReceiveStockTransferLineDto,
  ReturnStockTransferLineDto,
} from './stock-transfer.dto.js';

const uuid = '3f2b8c1e-5d4a-4b6f-9a1c-2e7d8f9a0b1c';

async function errorsFor<T extends object>(cls: new () => T, plain: object) {
  return validate(plainToInstance(cls, plain));
}

describe('stock transfer quantity limits', () => {
  it('accepts the Decimal(10,3) maximum', async () => {
    expect(await errorsFor(CreateStockTransferLineDto, { catalogItemId: uuid, requestedQty: 9999999.999 })).toHaveLength(0);
  });

  it.each([
    [CreateStockTransferLineDto, { catalogItemId: uuid, requestedQty: 100000000 }],
    [ApproveStockTransferLineDto, { id: uuid, approvedQty: 100000000 }],
    [ReceiveStockTransferLineDto, { id: uuid, destLocationId: uuid, receiveQty: 100000000 }],
    [ReturnStockTransferLineDto, { id: uuid, returnQty: 100000000 }],
  ])('rejects quantities above the maximum (%p)', async (cls, plain) => {
    const errors = await errorsFor(cls as new () => object, plain);
    expect(errors).toHaveLength(1);
    expect(errors[0].constraints).toHaveProperty('max');
  });
});
