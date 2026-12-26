import { ImportEntityType } from '@prisma/client';
import type { ParsedCsv } from './csv-parse.util.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SerializedImportJob } from './import-job.serializer.js';
import type { ImportVendorResolver } from './import-vendor.resolver.js';
import type { SupplierChunkedApplyRunner } from './supplier-price-list-apply.runner.js';
import {
  type ImportApplyInput,
  type ImportApplyPreparation,
  type ImportApplyRow,
  type ImportDryRunInput,
  type ImportTypeHandler,
  type VendorRef,
} from './import-type-handler.js';
import {
  assertPriceJumpsAccepted,
  assertPriceLossesAccepted,
} from './import-price-check.js';
import type { DryRunRowResult, ImportJobOptions } from './import.types.js';
import { assertFileBrand } from './supplier-price-list-brand-required.js';
import { planSupplierPriceListRows } from './supplier-price-list-import.dry-run.js';

/** Supplier price list imports. Matching is against the vendor's catalog and margin rules. */
export class SupplierPriceListImportHandler implements ImportTypeHandler {
  readonly entityType = ImportEntityType.SUPPLIER_PRICE_LIST;

  constructor(
    private readonly prisma: PrismaService,
    private readonly vendors: ImportVendorResolver,
    private readonly runner: SupplierChunkedApplyRunner,
  ) {}

  /** Stores the resolved vendor id on the job options, so later steps use the same vendor. */
  async prepareCreate(
    tenantId: string,
    sourceSystem: string,
    options: ImportJobOptions,
    mapping: Record<string, string>,
  ): Promise<void> {
    const vendor = await this.vendors.resolve(
      tenantId,
      sourceSystem,
      options.vendor_id,
    );
    options.vendor_id = vendor.id;
    await assertFileBrand(this.prisma, {
      tenantId,
      vendorId: vendor.id,
      mapping,
      options,
    });
  }

  async planDryRun(
    input: ImportDryRunInput,
    parsed: ParsedCsv,
  ): Promise<DryRunRowResult[]> {
    const vendor = await this.vendors.resolve(
      input.tenantId,
      input.sourceSystem,
      input.options.vendor_id,
    );
    return planSupplierPriceListRows(
      this.prisma,
      {
        tenantId: input.tenantId,
        vendorId: vendor.id,
        mapping: input.mapping,
        options: input.options,
      },
      parsed,
      input.planBudget,
    );
  }

  async prepareApply(input: {
    tenantId: string;
    job: { source_system: string };
    rows: ImportApplyRow[];
    applyOptions?: ImportJobOptions;
    effectiveOptions: ImportJobOptions;
  }): Promise<ImportApplyPreparation> {
    assertPriceJumpsAccepted(input.rows, input.applyOptions);
    assertPriceLossesAccepted(input.rows, input.applyOptions);
    const vendor = await this.vendors.resolve(
      input.tenantId,
      input.job.source_system,
      input.effectiveOptions.vendor_id,
    );
    return { vendor };
  }

  apply(input: ImportApplyInput): Promise<SerializedImportJob> {
    // prepareApply always sets the vendor before the job is locked.
    return this.runner.run(input, input.preparation.vendor as VendorRef);
  }
}
