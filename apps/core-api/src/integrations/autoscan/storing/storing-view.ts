import type { Prisma } from '@prisma/client';

/** One put-away line: the contract's `ArticleStoringLineItem`. */
export type StoringLineView = {
  /** `PutawayLine.id`: the contract `Id`. */
  id: string;
  sku: string;
  externalArticleId: string | null;
  name: string;
  unit: string;
  ean: string | null;
  oemNumbers: string[];
  /** Received into the receiving bin. */
  target: Prisma.Decimal;
  /** Already stored on a shelf. */
  actual: Prisma.Decimal;
  /** The article's default bin in the request's warehouse: where the scanner suggests to put it. */
  defaultBin: { code: string; name: string } | null;
  /** Minutes between the two bookings of a likely duplicate, while the hint is still shown. */
  duplicateMinutes: number | null;
};

/** The open lines of one purchase order: the contract's `ArticleStoringContainer`. */
export type StoringView = {
  id: string;
  number: string;
  vendorName: string;
  lines: StoringLineView[];
};

/** One row of the put-away task list: the contract's `ArticleStoringContainerSummary`. */
export type StoringSummaryView = {
  id: string;
  number: string;
  /** Earliest in-scope receipt, as the site-local date `YYYY-MM-DD`. */
  date: string;
  /** Net quantity stored so far, completed lines included; null when the lines' units differ. */
  stored: Prisma.Decimal | null;
  /** Net quantity received into the receiving bin; null when the lines' units differ. */
  received: Prisma.Decimal | null;
  unit: string;
};
