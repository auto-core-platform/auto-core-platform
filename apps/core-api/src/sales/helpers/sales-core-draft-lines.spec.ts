import { InvoiceLineKind, LegalEntityCountry, Prisma } from '@prisma/client';
import {
  ownDraftLines,
  withStoredCoreLines,
} from './sales-core-draft-lines.js';
import { takeStoredLine } from './invoice-line-items.helpers.js';

const money = (value: number) => new Prisma.Decimal(value);

const part = {
  id: 'part',
  catalog_item_id: 'battery',
  description: 'Battery',
  quantity: money(1),
  unit_price: money(100),
  tax_rate: money(19),
};
const deposit = {
  id: 'deposit',
  linked_line_id: 'part',
  line_kind: InvoiceLineKind.BATTERY_DEPOSIT,
  description: 'Batteriepfand',
  quantity: money(1),
  unit_price: money(6.3),
  tax_rate: money(19),
};
const charge = {
  ...deposit,
  id: 'charge',
  line_kind: InvoiceLineKind.CORE_CHARGE,
  description: 'Altteilpfand',
};
const sentPart = {
  id: 'part',
  catalogItemId: 'battery',
  description: 'Battery',
  quantity: 1,
  unitPrice: 100,
  taxRate: 19,
};

type Sent = Omit<typeof sentPart, 'id' | 'catalogItemId'> & {
  id?: string;
  catalogItemId?: string;
};
type Stored = Omit<typeof deposit, 'linked_line_id' | 'line_kind'> & {
  linked_line_id?: string;
  line_kind?: InvoiceLineKind;
  catalog_item_id?: string;
};

async function save(
  items: Sent[],
  stored: Stored[],
  country: LegalEntityCountry = LegalEntityCountry.DE,
) {
  const own = ownDraftLines(items, stored);
  const pool = [...own.matchable];
  const lines = await withStoredCoreLines(
    own.sent.map((item) => ({
      ...item,
      storedLine: takeStoredLine(item, pool),
    })),
    stored,
    () => Promise.resolve(new Map()),
    country,
  );
  return lines.map((line) => ({
    id: line.core?.id,
    description: line.description,
    quantity: Number(line.quantity),
    taxRate: Number(line.taxRate),
  }));
}

const partLine = { id: 'part', description: 'Battery', quantity: 1 };
const depositLine = { id: 'deposit', description: 'Batteriepfand' };

describe('withStoredCoreLines (AUT-4908)', () => {
  it('keeps lines and ids when nothing changed', async () => {
    await expect(save([sentPart], [part, deposit])).resolves.toEqual([
      { ...partLine, taxRate: 19 },
      { ...depositLine, quantity: 1, taxRate: 19 },
    ]);
  });

  it('lets the deposit follow the quantity of its part', async () => {
    const lines = await save([{ ...sentPart, quantity: 2 }], [part, deposit]);
    expect(lines.map((line) => line.quantity)).toEqual([2, 2]);
  });

  it('drops the linked line with its part', async () => {
    const other = { ...sentPart, id: undefined, catalogItemId: 'oil' };
    const lines = await save([other], [part, deposit]);
    expect(lines.map((line) => line.description)).toEqual(['Battery']);
  });

  it('ignores what is sent for a linked line, also a new name', async () => {
    const renamed = {
      ...sentPart,
      id: 'deposit',
      catalogItemId: undefined,
      description: 'Batteriepfand 70 Ah',
    };
    const lines = await save([sentPart, renamed], [part, deposit]);
    expect(lines.map((line) => line.description)).toEqual([
      'Battery',
      'Batteriepfand',
    ]);
  });

  it('lets the core charge follow the VAT rate, the German deposit not', async () => {
    const lines = await save(
      [{ ...sentPart, taxRate: 7 }],
      [part, charge, deposit],
    );
    expect(lines.map((line) => line.taxRate)).toEqual([7, 7, 19]);
  });

  it('lets an Austrian deposit follow the VAT rate of the part', async () => {
    const lines = await save(
      [{ ...sentPart, taxRate: 10 }],
      [part, deposit],
      LegalEntityCountry.AT,
    );
    expect(lines.map((line) => line.taxRate)).toEqual([10, 10]);
  });

  it('finds the part by its id among two equal lines', () => {
    const pool = [
      { ...part, id: 'first' },
      { ...part, id: 'second' },
    ];
    expect(takeStoredLine({ ...sentPart, id: 'second' }, pool)?.id).toBe(
      'second',
    );
  });
});
