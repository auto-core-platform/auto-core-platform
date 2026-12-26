import { Prisma } from '@prisma/client';

type LaborHoursLine = {
  quantity: Prisma.Decimal | number | string;
  is_fixed_price?: boolean | null;
  standard_aw?: Prisma.Decimal | number | string | null;
};

/**
 * AUT-4352: hours of a LABOR line. A time-priced line bills its hours as quantity; a fixed-price line
 * bills units, and `standard_aw` keeps the hours of one unit for planning and key figures.
 */
export function laborLineHours(line: LaborHoursLine): Prisma.Decimal {
  const quantity = new Prisma.Decimal(line.quantity);
  return line.is_fixed_price ? quantity.mul(line.standard_aw ?? 0) : quantity;
}
