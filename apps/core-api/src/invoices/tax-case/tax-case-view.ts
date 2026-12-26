import type { InvoiceTaxCase } from '@prisma/client';
import type {
  InvoiceTaxCaseViewDto,
  SetInvoiceTaxCaseDto,
} from './dto/tax-case.dto.js';
import {
  missingTaxCaseConditions,
  suggestTaxCase,
  TAX_CASES,
  type TaxCaseContext,
  type TaxCaseEvidence,
} from './tax-case.js';

export function taxCaseEvidenceOf(dto: SetInvoiceTaxCaseDto): TaxCaseEvidence {
  return {
    viesResult: dto.viesResult ?? null,
    viesCheckedOn: dto.viesResult ? (dto.viesCheckedOn ?? null) : null,
    viesMissingConfirmed: dto.viesMissingConfirmed === true,
    proofPresent: dto.proofPresent === true,
  };
}

export function taxCaseView(
  taxCase: InvoiceTaxCase,
  context: TaxCaseContext,
  evidence: TaxCaseEvidence,
): InvoiceTaxCaseViewDto {
  return {
    taxCase,
    suggestion: suggestTaxCase(context),
    options: TAX_CASES.map((option) => ({
      taxCase: option,
      missing: missingTaxCaseConditions(option, context, evidence),
    })),
    sellerVatId: context.seller.vat_id,
    customerVatId: context.customer.vat_id,
    viesResult: evidence.viesResult ?? null,
    viesCheckedOn: evidence.viesCheckedOn ?? null,
    viesMissingConfirmed: evidence.viesMissingConfirmed === true,
    proofPresent: evidence.proofPresent === true,
  };
}
