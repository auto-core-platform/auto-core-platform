import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import {
  NotFoundException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Readable } from 'node:stream';
import { VehiclePayableContractService } from './vehicle-payable-contract.service.js';

const stored = {
  contract_storage_bucket: 'bucket',
  contract_storage_key: 'vehicle-purchase-contracts/t1/p1/contract-x.pdf',
  contract_filename: 'Kaufvertrag.pdf',
  contract_content_type: 'application/pdf',
};

function setup(found: object | null = stored) {
  const updateMany = jest.fn(async (args: { data: object }) => args);
  const publish = jest.fn(async (args: { key: string }) => args);
  const stream = Readable.from(['%PDF']);
  const findFirst = jest.fn(async (args: { where: object }) => {
    void args;
    return found;
  });
  const service = new VehiclePayableContractService(
    { vehiclePurchase: { findFirst, updateMany } } as never,
    { getTenantId: async () => 't1' } as never,
    { listAuthorizedSiteIds: async () => ['s1'] } as never,
    {
      publishImmutableObject: publish,
      getPdfStream: async () => ({ stream }),
    } as never,
  );
  return { service, findFirst, updateMany, publish, stream };
}

const pdf = {
  originalname: 'Kaufvertrag.pdf',
  buffer: Buffer.from('%PDF-1.7'),
};

describe('signed vehicle purchase contract (AUT-4417)', () => {
  const bucket = process.env.INVOICE_PDF_BUCKET;
  beforeAll(() => {
    process.env.INVOICE_PDF_BUCKET = 'test-bucket';
  });
  afterAll(() => {
    if (bucket === undefined) delete process.env.INVOICE_PDF_BUCKET;
    else process.env.INVOICE_PDF_BUCKET = bucket;
  });

  it('stores the file under the purchase and returns it again', async () => {
    const { service, updateMany, publish, stream } = setup();
    await service.upload('p1', pdf);
    const { key } = publish.mock.calls[0][0];
    expect(key).toMatch(/^vehicle-purchase-contracts\/t1\/p1\/contract-/);
    expect(updateMany.mock.calls[0][0].data).toMatchObject({
      contract_storage_key: key,
      contract_filename: 'Kaufvertrag.pdf',
      contract_content_type: 'application/pdf',
    });
    await expect(service.download('p1')).resolves.toEqual({
      stream,
      filename: 'Kaufvertrag.pdf',
      contentType: 'application/pdf',
    });
  });

  it('refuses other file types and stores nothing', async () => {
    const { service, publish } = setup();
    await expect(
      service.upload('p1', { buffer: Buffer.from('hello') }),
    ).rejects.toThrow(UnsupportedMediaTypeException);
    expect(publish).not.toHaveBeenCalled();
  });

  it.each([
    { acquisition_kind: 'TRADE_IN', status: 'DRAFT' },
    { acquisition_kind: 'DIRECT', status: 'CANCELLED' },
  ])('stores no signed copy on a purchase that is %o', async (found) => {
    const { service, publish } = setup(found);
    await expect(service.upload('p1', pdf, 'purchase')).rejects.toThrow(
      UnprocessableEntityException,
    );
    expect(publish).not.toHaveBeenCalled();
  });

  it('asks for a received car only on the payable side (AUT-4509)', async () => {
    const { service, findFirst } = setup({
      acquisition_kind: 'DIRECT',
      status: 'DRAFT',
    });
    await service.upload('p1', pdf, 'purchase');
    await service.upload('p1', pdf);
    const [fromPurchase, fromPayable] = findFirst.mock.calls.map(
      ([args]) => args.where,
    );
    expect(fromPurchase).not.toHaveProperty('payable_due_date');
    expect(fromPayable).toHaveProperty('payable_due_date');
  });

  it('answers not found without a contract or outside the sites', async () => {
    await expect(
      setup({ contract_storage_key: null }).service.download('p1'),
    ).rejects.toThrow(NotFoundException);
    await expect(setup(null).service.upload('p1', pdf)).rejects.toThrow(
      NotFoundException,
    );
  });
});
