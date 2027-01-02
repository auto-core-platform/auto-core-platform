import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate, type ValidationError } from 'class-validator';
import { ReceivePurchaseOrderDto } from './receive-items.dto.js';

const collectConstraintMessages = (errors: ValidationError[]): string[] =>
  errors.flatMap((error) => [
    ...(error.constraints ? Object.values(error.constraints) : []),
    ...collectConstraintMessages(error.children ?? []),
  ]);

describe('ReceivePurchaseOrderDto', () => {
  it('accepts valid decimal quantities up to 3 decimal places', async () => {
    for (const quantity of [0.001, 0.5, 1.5, 4]) {
      const dto = plainToInstance(ReceivePurchaseOrderDto, {
        items: [
          {
            itemId: '550e8400-e29b-41d4-a716-446655440000',
            quantity,
          },
        ],
      });

      const errors = await validate(dto);
      expect(errors).toEqual([]);
    }
  });

  it('rejects quantities with more than 3 decimal places', async () => {
    const dto = plainToInstance(ReceivePurchaseOrderDto, {
      items: [
        {
          itemId: '550e8400-e29b-41d4-a716-446655440000',
          quantity: 1.5001,
        },
      ],
    });

    const errors = await validate(dto);
    const messages = collectConstraintMessages(errors);

    expect(messages).toContain(
      'quantity must be a number conforming to the specified constraints',
    );
  });

  it('rejects zero and negative quantities', async () => {
    for (const quantity of [0, -1, -0.001]) {
      const dto = plainToInstance(ReceivePurchaseOrderDto, {
        items: [
          {
            itemId: '550e8400-e29b-41d4-a716-446655440000',
            quantity,
          },
        ],
      });

      const errors = await validate(dto);
      const messages = collectConstraintMessages(errors);

      expect(messages).toContain('quantity must not be less than 0.001');
    }
  });

  const itemId = '550e8400-e29b-41d4-a716-446655440000';

  it('accepts delivery note, delivery date and note', async () => {
    const dto = plainToInstance(ReceivePurchaseOrderDto, {
      items: [{ itemId, quantity: 1 }],
      deliveryNoteNumber: 'LS-4711',
      receivedOn: '2026-12-01',
      note: 'Karton beschädigt',
    });

    expect(await validate(dto)).toEqual([]);
  });

  it.each(['2026-13-01', '2026-00-10', '2026-02-30'])(
    'rejects the impossible delivery date %s',
    async (receivedOn) => {
      const dto = plainToInstance(ReceivePurchaseOrderDto, {
        items: [{ itemId, quantity: 1 }],
        receivedOn,
      });

      const properties = (await validate(dto)).map((error) => error.property);
      expect(properties).toEqual(['receivedOn']);
    },
  );

  it('rejects a malformed delivery date and over-long texts', async () => {
    const dto = plainToInstance(ReceivePurchaseOrderDto, {
      items: [{ itemId, quantity: 1 }],
      deliveryNoteNumber: 'x'.repeat(101),
      receivedOn: '01.12.2026',
      note: 'x'.repeat(501),
    });

    const properties = (await validate(dto)).map((error) => error.property);
    expect(properties.sort()).toEqual([
      'deliveryNoteNumber',
      'note',
      'receivedOn',
    ]);
  });
});
