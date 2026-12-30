import { PdfStorage } from '../../src/common/pdf/pdf-storage.js';
import { sha256Of } from '../../src/e-invoice/inbound/supplier-e-invoice-archive.js';
import { SupplierEInvoiceValidator } from '../../src/e-invoice/inbound/supplier-e-invoice-validator.js';
import type { InboundEInvoiceProfile } from '../../src/finance/einvoice/einvoice-profile.registry.js';
import {
  type EInvoiceValidationEvidence,
  EInvoiceValidatorError,
} from '../../src/finance/einvoice/einvoice-validator.client.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { createE2eApp } from '../helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  type TestTenantResult,
} from '../tenant-test-utils.js';
import { createFakeGcs } from './fake-gcs.js';

export const REPORT_SHA = 'e'.repeat(64);
/** The buyer in the samples. */
const COMPANY = 'Autohaus Muster GmbH';

class StubValidator extends SupplierEInvoiceValidator {
  answer: 'ACCEPT' | 'REJECT' | 'DOWN' = 'ACCEPT';

  protected async request(
    _serviceUrl: string,
    profile: InboundEInvoiceProfile,
    xml: Buffer,
  ): Promise<EInvoiceValidationEvidence> {
    if (this.answer === 'DOWN') {
      throw new EInvoiceValidatorError('VALIDATOR_UNAVAILABLE', 'down');
    }
    return {
      decision: this.answer,
      xmlSha256: sha256Of(xml),
      profileCode: profile.profileCode,
      profileVersion: profile.profileVersion,
      validatorVersion: profile.validatorVersion,
      bundleVersion: profile.bundleVersion,
      bundleSha256: profile.bundleSha256,
      reportSha256: REPORT_SHA,
      findings:
        this.answer === 'REJECT'
          ? [{ ruleId: 'BR-CO-15', severity: 'fatal' }]
          : [],
    };
  }
}

const ENV = {
  E_INVOICE_VALIDATOR_URL: 'http://validator.test',
  INVOICE_PDF_BUCKET: 'archive.test',
};

/** The app with fakes for GCS and the validator service; PDFs and XML are read by the real process. */
export async function createSupplierEInvoiceApp() {
  const before = Object.keys(ENV).map(
    (name) => [name, process.env[name]] as const,
  );
  Object.assign(process.env, ENV);
  const validator = new StubValidator();
  const gcs = createFakeGcs();
  const storage = new PdfStorage();
  Object.assign(storage, { storage: gcs });
  const app = await createE2eApp(
    (builder) =>
      builder
        .overrideProvider(SupplierEInvoiceValidator)
        .useValue(validator)
        .overrideProvider(PdfStorage)
        .useValue(storage),
    { productionErrorFilter: true },
  );
  const restoreEnv = () => {
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
  return { app, validator, gcs, restoreEnv };
}

/** An Austrian tenant whose company is the buyer of the samples. */
export async function createReceivingCompany(
  basePrisma: PrismaService,
  prefix: string,
): Promise<{
  tenant: TestTenantResult;
  legalEntityId: string;
  siteId: string;
}> {
  const tenant = await createTestTenant(basePrisma, prefix);
  const scoped = createTenantAwarePrisma(basePrisma, tenant.tenantId);
  const site = await scoped.site.findFirstOrThrow({
    select: { id: true, legal_entity_id: true },
  });
  await scoped.legalEntity.update({
    where: { id: site.legal_entity_id },
    data: { name: COMPANY },
  });
  return { tenant, legalEntityId: site.legal_entity_id, siteId: site.id };
}

export async function cleanUpReceivingCompany(
  basePrisma: PrismaService,
  tenantId: string,
): Promise<void> {
  const scoped = createTenantAwarePrisma(basePrisma, tenantId);
  await scoped.purchaseInvoice.updateMany({
    data: { supplier_e_invoice_receipt_id: null },
  });
  await scoped.supplierEInvoiceValidation.deleteMany({});
  await scoped.supplierEInvoiceReceipt.updateMany({
    data: { conflicting_receipt_id: null },
  });
  await scoped.supplierEInvoiceReceipt.deleteMany({});
  await cleanupTestTenantGraph(basePrisma, tenantId);
}
