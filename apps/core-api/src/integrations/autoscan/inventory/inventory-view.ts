import type { InventoryCountStatus, Prisma } from '@prisma/client';

/** One count line: an article in a bin with the expected and the latest counted quantity. */
export type CountLineView = {
  /** `InventoryCountLine.id`: the contract line `Id`. */
  id: string;
  sku: string;
  externalArticleId: string | null;
  name: string;
  unit: string;
  ean: string | null;
  oemNumbers: string[];
  storageCode: string;
  storageName: string;
  /** Booked quantity at the opening of the count; 0 for a blind count. */
  target: Prisma.Decimal;
  /** The latest entry; null until counted. */
  counted: Prisma.Decimal | null;
};

/** A count the scanner may work on, with the lines in the request's warehouse. */
export type CountView = {
  id: string;
  number: string;
  description: string;
  effectiveDate: Date;
  status: InventoryCountStatus;
  lines: CountLineView[];
};
