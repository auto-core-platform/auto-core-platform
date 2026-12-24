import { CostBearer, Prisma } from '@prisma/client';
import { allowedInvoiceTaxRates } from '../sales/helpers/invoice-item-validation.helpers.js';
import { ImportRowDomainError } from './import-apply.errors.js';
import type { ImportJobOptions, ImportRowIssue } from './import.types.js';
import { wholeLineNet } from './open-workshop-order-import.price.js';
import {
  OPEN_ORDER_ISSUES,
  type ImportedOrder,
  type OpenOrderLineRow,
} from './open-workshop-order-import.types.js';

/** VAT20, with the country in front AT_VAT20, and for an exchange part CORE_VAT20 or AT_CORE_VAT20. */
const RATE_CODE = /^(?:[A-Z]{2}_)?(CORE_)?VAT(\d{1,2}(?:\.\d{1,2})?)$/;

type TaxCountry = ImportedOrder['tax_country'];
type LineTax = {
  /** Null leaves the rate to ACP, as for a line somebody enters without one. */
  rate: string | null;
  errors: ImportRowIssue[];
  warnings: ImportRowIssue[];
};

/** The rate a code stands for. What the user configured wins over the codes ACP reads itself. */
function rateOfCode(code: string, configured: Record<string, number> = {}) {
  if (Object.hasOwn(configured, code)) {
    return { rate: configured[code], isCore: false };
  }
  const match = RATE_CODE.exec(code);
  return match && { rate: Number(match[2]), isCore: match[1] !== undefined };
}

function notAllowedIssue(
  rate: number,
  country: TaxCountry,
  taxCode: string,
): ImportRowIssue | null {
  const allowed = allowedInvoiceTaxRates(country);
  if (allowed.includes(rate)) return null;
  const allowedRates = allowed.join(', ');
  return {
    code: OPEN_ORDER_ISSUES.LINE_TAX_RATE_NOT_ALLOWED,
    message: `Tax code ${taxCode} means ${rate} %; the company of the site can only bill ${allowedRates} %`,
    field: 'vat_code',
    params: { taxCode, rate: String(rate), allowedRates },
  };
}

const warning = (
  code: string,
  message: string,
  taxCode: string,
): ImportRowIssue => ({
  code,
  message,
  field: 'vat_code',
  params: { taxCode },
});

/** VAT rate of a line from the tax code of the file, and what somebody has to do before the line can be billed. */
export function lineTax(
  row: OpenOrderLineRow,
  bearer: CostBearer,
  country: TaxCountry,
  options: ImportJobOptions,
): LineTax {
  // Internal work is never invoiced, so its code says nothing about a rate.
  if (bearer === CostBearer.INTERNAL) {
    return { rate: null, errors: [], warnings: [] };
  }
  const code = row.vat_code ?? '';
  const known = rateOfCode(code, options.open_order_tax_codes);
  if (!known) {
    const unknown = warning(
      OPEN_ORDER_ISSUES.LINE_TAX_CODE_UNKNOWN,
      `Tax code ${code} is unknown; ACP chooses the rate as for a new line`,
      code,
    );
    return { rate: null, errors: [], warnings: [unknown] };
  }
  const refused = notAllowedIssue(known.rate, country, code);
  if (refused) return { rate: null, errors: [refused], warnings: [] };
  const warnings: ImportRowIssue[] = [];
  if (known.isCore) {
    warnings.push(
      warning(
        OPEN_ORDER_ISSUES.LINE_CORE_TAX,
        `Tax code ${code} is for an exchange part; ACP does not add the VAT on the old part`,
        code,
      ),
    );
  }
  if (known.rate === 0 && !wholeLineNet(row).isZero()) {
    warnings.push(
      warning(
        OPEN_ORDER_ISSUES.LINE_ZERO_RATE,
        'The line has 0 % VAT; ACP needs a reason on it before it can be invoiced',
        code,
      ),
    );
  }
  return {
    rate: new Prisma.Decimal(known.rate).toFixed(2),
    errors: [],
    warnings,
  };
}

/** The rate check of the preview, repeated because the country of the company can have changed since. */
export function assertTaxRateAllowed(
  line: Pick<OpenOrderLineRow, 'vat_code'> & { tax_rate?: string | null },
  country: TaxCountry,
): void {
  if (line.tax_rate == null) return;
  const refused = notAllowedIssue(
    Number(line.tax_rate),
    country,
    line.vat_code ?? '',
  );
  if (refused) {
    throw new ImportRowDomainError(
      refused.code,
      refused.message,
      refused.params,
    );
  }
}
