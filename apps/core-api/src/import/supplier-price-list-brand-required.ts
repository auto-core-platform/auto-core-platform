/** A supplier with several brands needs a brand column or a brand for the whole file (AUT-4668). */
import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type { ImportJobOptions } from './import.types.js';

export function suppliesSeveralBrands(
  brands: Array<{ vendors: Array<{ id: string }> }>,
  vendorId: string,
): boolean {
  return (
    brands.filter(({ vendors }) => vendors.some(({ id }) => id === vendorId))
      .length > 1
  );
}

/** Refuses the import before anything is staged. */
export async function assertFileBrand(
  prisma: PrismaService,
  input: {
    tenantId: string;
    vendorId: string;
    mapping: Record<string, string>;
    options: ImportJobOptions;
  },
): Promise<void> {
  const { tenantId, vendorId, mapping, options } = input;
  if (mapping.brand) return;
  if (options.brand_id !== undefined) {
    const chosen = await prisma.brand.count({
      where: { tenant_id: tenantId, id: options.brand_id },
    });
    if (chosen === 0) {
      throw new BadRequestException({
        code: IMPORT_ERROR_CODES.FILE_BRAND_NOT_FOUND,
        message: 'Gewählte Marke nicht gefunden',
      });
    }
    return;
  }
  const supplied = await prisma.brand.count({
    where: { tenant_id: tenantId, vendors: { some: { id: vendorId } } },
  });
  if (supplied > 1) {
    throw new BadRequestException({
      code: IMPORT_ERROR_CODES.FILE_BRAND_REQUIRED,
      message:
        'Der Lieferant liefert mehrere Marken: Markenspalte zuordnen oder Marke wählen',
    });
  }
}
