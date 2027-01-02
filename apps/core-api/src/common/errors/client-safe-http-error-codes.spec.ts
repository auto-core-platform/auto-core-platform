import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loanerOverlapException } from '../../loaner-vehicles/loaner.errors.js';
import { WARRANTY_CLAIM_ERROR_CODES } from '../../warranty-claim/warranty-claim.rules.js';
import { IMPORT_ERROR_CODES } from '../../import/import.constants.js';
import {
  CLIENT_SAFE_HTTP_ERROR_CODES,
  pickClientSafeHttpErrorDetails,
  pickClientSafeHttpErrorParams,
  pickClientSafeHttpErrorStructuredDetails,
} from './client-safe-http-error-codes.js';
import {
  PUBLIC_ERROR_CODE_REGISTRY,
  listPublicWireErrorCodes,
} from './public-error-code-registry.js';

const API_SRC_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));

/** Every IMPORT_ERROR_CODES member referenced by non-test files under import/, recursively scanned. Includes row-issue codes that are never thrown as HTTP errors. */
function clientFacingImportCodes(): string[] {
  const keys = new Set<keyof typeof IMPORT_ERROR_CODES>();
  const importDir = resolve(API_SRC_ROOT, 'import');

  function scanDir(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        scanDir(fullPath);
      } else if (
        entry.name.endsWith('.ts') &&
        !entry.name.endsWith('.spec.ts') &&
        !entry.name.endsWith('.test.ts') &&
        entry.name !== 'import.constants.ts'
      ) {
        const source = readFileSync(fullPath, 'utf8');
        for (const match of source.matchAll(
          /IMPORT_ERROR_CODES\.([A-Z0-9_]+)/g,
        )) {
          keys.add(match[1] as keyof typeof IMPORT_ERROR_CODES);
        }
      }
    }
  }

  scanDir(importDir);
  return [...keys].map((key) => IMPORT_ERROR_CODES[key]).sort();
}

const ACCOUNTING_EXPORT_HTTP_EXCEPTION =
  /new\s+(?:BadRequest|Unauthorized|Forbidden|NotFound|Conflict|UnprocessableEntity|Http)Exception\(\s*\{/g;

/** Codes thrown as Nest HTTP exceptions under finance/accounting-export. Row-level blocker codes are not included. */
function accountingExportHttpExceptionCodes(): string[] {
  const codes = new Set<string>();
  collectAccountingExportHttpExceptionCodes(
    resolve(API_SRC_ROOT, 'finance/accounting-export'),
    codes,
  );
  return [...codes].sort();
}

function collectAccountingExportHttpExceptionCodes(
  dir: string,
  codes: Set<string>,
): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      collectAccountingExportHttpExceptionCodes(fullPath, codes);
      continue;
    }
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.spec.ts')) {
      continue;
    }
    const source = readFileSync(fullPath, 'utf8');
    for (const match of source.matchAll(ACCOUNTING_EXPORT_HTTP_EXCEPTION)) {
      const start = match.index ?? 0;
      const code = source
        .slice(start, start + 400)
        .match(/code:\s*'([A-Z][A-Z0-9_]*)'/);
      if (code) {
        codes.add(code[1]);
      }
    }
  }
}

function readWebPublicErrorCodes(): Set<string> {
  const source = readFileSync(
    resolve(REPO_ROOT, 'apps/core-web/src/api/generated/public-error-codes.ts'),
    'utf8',
  );
  return new Set(
    [...source.matchAll(/"([A-Z][A-Z0-9_]+)"/g)].map((match) => match[1]),
  );
}

/** Wire codes thrown as `CUSTOM_FIELD_*` (constants plus `code: 'CUSTOM_FIELD_…'` literals). */
function thrownCustomFieldCodes(): string[] {
  const codes = new Set<string>();
  const constants = readFileSync(
    resolve(API_SRC_ROOT, 'custom-fields/custom-fields.constants.ts'),
    'utf8',
  );
  for (const match of constants.matchAll(
    /export const CUSTOM_FIELD_[A-Z0-9_]+_CODE\s*=\s*\n?\s*'([A-Z0-9_]+)'/g,
  )) {
    codes.add(match[1]);
  }

  function scanDir(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        scanDir(fullPath);
        continue;
      }
      if (
        !entry.name.endsWith('.ts') ||
        entry.name.endsWith('.spec.ts') ||
        entry.name === 'client-safe-http-error-codes.ts'
      ) {
        continue;
      }
      const source = readFileSync(fullPath, 'utf8');
      for (const match of source.matchAll(
        /code:\s*'([A-Z0-9_]*CUSTOM_FIELD_[A-Z0-9_]*)'/g,
      )) {
        codes.add(match[1]);
      }
    }
  }

  scanDir(API_SRC_ROOT);
  return [...codes].sort();
}

/** Codes passed to a Nest HTTP exception as a `code: '…'` string literal. Codes thrown through constant objects are not scanned. */
function thrownDomainCodes(): string[] {
  const codes = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (
        entry.name.endsWith('.ts') &&
        !/\.(spec|test)\.ts$/.test(entry.name)
      ) {
        const source = readFileSync(full, 'utf8');
        for (const m of source.matchAll(
          /new\s+\w*Exception\(\s*\{[^}]{0,400}?code:\s*'([A-Z][A-Z0-9_]+)'/g,
        )) {
          codes.add(m[1]);
        }
      }
    }
  };
  walk(API_SRC_ROOT);
  return [...codes];
}

/** Reviewed internal gap: codes thrown but deliberately not client-safe (AUT-1995 baseline plus masked upstream failures). */
function readReviewedInternalBaseline(): Set<string> {
  const codes = (
    JSON.parse(
      readFileSync(
        resolve(REPO_ROOT, 'tools/error-codes-unlisted-baseline.json'),
        'utf8',
      ),
    ) as { codes: string[] }
  ).codes;
  // PROVIDER_READ_FAILED is an upstream failure code that is masked on purpose.
  return new Set([...codes, 'PROVIDER_READ_FAILED']);
}

function readLocaleErrorTexts(language: 'de' | 'en'): Record<string, string> {
  const bundle = JSON.parse(
    readFileSync(resolve(REPO_ROOT, `locales/${language}/errors.json`), 'utf8'),
  ) as { codes: Record<string, string> };
  return bundle.codes;
}

describe('client-safe HTTP error codes', () => {
  it('exposes and translates the bank reconciliation conflict code', () => {
    const code = 'BANK_RECONCILIATION_CONFLICT';
    expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
    expect(readWebPublicErrorCodes().has(code)).toBe(true);
    expect(readLocaleErrorTexts('de')[code]).toMatch(/Banktransaktion/);
    expect(readLocaleErrorTexts('en')[code]).toMatch(/transfer/);
  });

  it('exposes and translates the separate bank undo codes (AUT-2659)', () => {
    const codes = [
      'BANK_UNDO_NOT_LATEST',
      'BANK_UNDO_INVOICE_CHANGED',
      'BANK_PERIOD_LOCKED',
    ];
    for (const code of codes) {
      expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
      expect(readWebPublicErrorCodes().has(code)).toBe(true);
    }
    expect(readLocaleErrorTexts('de').BANK_UNDO_NOT_LATEST).toMatch(
      /^Zuerst die zuletzt zugeordnete Zahlung/,
    );
    expect(readLocaleErrorTexts('en').BANK_UNDO_NOT_LATEST).toMatch(
      /^Undo the most recently allocated payment/,
    );
  });

  it('lists workshop command error codes', () => {
    for (const code of [
      'AUDIO_EMPTY',
      'AUDIO_TOO_LARGE',
      'AUDIO_UNSUPPORTED_TYPE',
      'COMMAND_ID_REUSED',
      'CONTRACT_VERSION_UNSUPPORTED',
      'DURATION_REQUIRED',
      'HUMAN_ONLY_EXCLUDED',
      'INTENT_INCOMPLETE',
      'LOANER_NOT_PERMITTED',
      'LOANER_VEHICLE_OVERDUE',
      'LOCALE_UNSUPPORTED',
      'PLAN_STALE',
      'RESOURCE_AMBIGUOUS',
      'RESOURCE_MISSING',
      'SELECTION_NOT_OFFERED',
      'SESSION_NOT_FOUND',
      'SITE_MISMATCH',
      'TEXT_TOO_LONG',
      'TIME_CONTRADICTORY',
      'TIME_IN_PAST',
      'TRANSCRIPT_EMPTY',
      'UNSUPPORTED_GRAMMAR',
      'UNSUPPORTED_SERVICE',
    ]) {
      expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
    }
  });
  // The global filter drops any code that is not in this set, so a warranty code missing here would never reach
  // the client. This keeps the two lists in step.
  it('lists every warranty claim code', () => {
    for (const code of Object.values(WARRANTY_CLAIM_ERROR_CODES)) {
      expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
    }
  });

  // The global filter drops any code that is not in this set, so an accounting-export
  // HTTP exception missing here arrives as HTTP_422 or HTTP_409. Row-level blocker
  // codes are response-body issues and stay off this list.
  it('lists every accounting-export HTTP exception code', () => {
    const codes = accountingExportHttpExceptionCodes();
    expect(codes).toEqual([
      'ACCOUNTING_ALLOCATION_NOT_MISSING',
      'ACCOUNTING_DEBTOR_ACCOUNT_MISSING',
      'EXPORT_ALREADY_WITHDRAWN',
      'EXPORT_BLOCKED',
      'EXPORT_EMPTY_PERIOD',
      'EXPORT_IDEMPOTENCY_CONFLICT',
      'EXPORT_INVALID_RANGE',
      'EXPORT_OVERLAP_NOT_ACKNOWLEDGED',
      'EXPORT_PERIOD_NOT_CLOSED',
      'EXPORT_PREVIEW_STALE',
      'EXPORT_PROFILE_DISABLED',
      'EXPORT_PROFILE_NOT_READY',
      'EXPORT_RANGE_CROSSES_FISCAL_YEAR',
      'EXPORT_RANGE_REVERSED',
      'EXPORT_RANGE_TOO_LARGE',
      'EXPORT_SCOPE_INCOMPLETE',
      'EXPORT_SERIALIZER_UNSUPPORTED',
      'EXPORT_WITHDRAW_LATER_RUN_FIRST',
    ]);
    for (const code of codes) {
      expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
      expect(readWebPublicErrorCodes().has(code)).toBe(true);
    }
  });

  // AUT-1995: the global filter reduces unlisted codes to HTTP_<status>, so every loaner constant must be listed,
  // published to the web app and translated in both languages.
  it('lists, publishes and translates every LOANER_* code from loaner.constants.ts', () => {
    const source = readFileSync(
      resolve(API_SRC_ROOT, 'loaner-vehicles/loaner.constants.ts'),
      'utf8',
    );
    const codes = [
      ...source.matchAll(/export const (LOANER_[A-Z_]+) = '\1';/g),
    ].map((match) => match[1]);
    expect(codes.length).toBeGreaterThanOrEqual(9);
    const de = readLocaleErrorTexts('de');
    const en = readLocaleErrorTexts('en');
    for (const code of codes) {
      expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
      expect(readWebPublicErrorCodes().has(code)).toBe(true);
      expect(de[code]).toBeTruthy();
      expect(en[code]).toBeTruthy();
    }
  });

  it('forwards the booked period and the minimum odometer for loaner errors', () => {
    expect(
      pickClientSafeHttpErrorParams({
        code: 'LOANER_BOOKING_OVERLAP',
        bookedFrom: '07.12.2026 08:30',
        bookedTo: '07.12.2026 19:00',
        internalNote: 'x',
      }),
    ).toEqual({ bookedFrom: '07.12.2026 08:30', bookedTo: '07.12.2026 19:00' });
    expect(
      pickClientSafeHttpErrorParams({
        code: 'LOANER_BOOKING_OVERLAP',
        bookedFrom: '07.12.2026 08:30',
        bookedTo: '07.12.2026 19:00',
        bookedBy: 'Pilot Customer',
      }),
    ).toEqual({
      bookedFrom: '07.12.2026 08:30',
      bookedTo: '07.12.2026 19:00',
      bookedBy: 'Pilot Customer',
    });
  });

  // AUT-2349: the filter dropped what the service set, so the real service body must survive it.
  it('forwards the follow-up customer name from the real loaner overlap body and nothing else', () => {
    const body = loanerOverlapException(
      {
        from: new Date('2026-12-12T07:00:00.000Z'),
        to: new Date('2026-12-12T16:00:00.000Z'),
      },
      { first_name: 'Pilot', last_name: 'Customer', company_name: null },
    ).getResponse() as Record<string, unknown>;
    expect(pickClientSafeHttpErrorParams(body)).toEqual({
      bookedFrom: '12.12.2026 08:00',
      bookedTo: '12.12.2026 17:00',
      bookedBy: 'Pilot Customer',
    });
    expect(
      pickClientSafeHttpErrorParams({
        code: 'LOANER_ODOMETER_IN_INVALID',
        minOdometer: '18450',
      }),
    ).toEqual({ minOdometer: '18450' });
  });

  it('lists the free-text part line code so agents and clients can tell it apart from a site error', () => {
    expect(CLIENT_SAFE_HTTP_ERROR_CODES.has('NOT_A_CATALOG_LINE')).toBe(true);
  });

  // Regression: the global filter drops unlisted codes, so a cursor request with page/pageSize lost its typed 400.
  it('lists the ADR-0035 cursor param code', () => {
    expect(
      CLIENT_SAFE_HTTP_ERROR_CODES.has('LIST_CURSOR_PARAM_FORBIDDEN'),
    ).toBe(true);
    expect(readWebPublicErrorCodes().has('LIST_CURSOR_PARAM_FORBIDDEN')).toBe(
      true,
    );
  });

  it('lists D5 Sales Orders cursor validation codes in allowlist and public registry', () => {
    for (const code of ['LIST_PARAMS_UNSUPPORTED', 'LIST_STATUS_INVALID']) {
      expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
      expect(readWebPublicErrorCodes().has(code)).toBe(true);
    }
  });

  it('lists ADR-0038 scope context wire codes', () => {
    for (const code of ['CONTEXT_REQUIRED', 'CONTEXT_MISMATCH']) {
      expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
      expect(readWebPublicErrorCodes().has(code)).toBe(true);
    }
  });

  it('lists ADR-0037 guarded inventory price wire codes', () => {
    for (const code of [
      'GUARDED_REQUEST_INVALID',
      'IDEMPOTENCY_KEY_EXPIRED',
      'IDEMPOTENCY_KEY_REUSED',
      'INVENTORY_REVISION_CONFLICT',
      'OPERATION_FENCED',
      'OPERATION_UNRESOLVED',
      'OUTCOME_UNAVAILABLE',
    ]) {
      expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
    }
  });

  it('lists LIST_CURSOR_INVALID for ADR-0035 cursor binding failures', () => {
    expect(CLIENT_SAFE_HTTP_ERROR_CODES.has('LIST_CURSOR_INVALID')).toBe(true);
  });

  it('lists the duplicate vendor bill number code (AUT-1524)', () => {
    expect(
      CLIENT_SAFE_HTTP_ERROR_CODES.has('PURCHASE_INVOICE_DUPLICATE_NUMBER'),
    ).toBe(true);
    expect(
      readWebPublicErrorCodes().has('PURCHASE_INVOICE_DUPLICATE_NUMBER'),
    ).toBe(true);
  });

  it('lists saved-view error codes (AUT-938 / AUT-942) and publishes them to the web app', () => {
    for (const code of [
      'SAVED_VIEW_LIMIT',
      'SAVED_VIEW_CHANGED',
      'SAVED_VIEW_DUPLICATE',
      'SAVED_VIEW_INVALID',
      'ALREADY_IMPORTED',
    ]) {
      expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
      expect(readWebPublicErrorCodes().has(code)).toBe(true);
    }
  });

  it('lists the active-order conflict code and forwards only its order ids', () => {
    expect(CLIENT_SAFE_HTTP_ERROR_CODES.has('VEHICLE_HAS_ACTIVE_ORDER')).toBe(
      true,
    );
    expect(
      pickClientSafeHttpErrorDetails({
        code: 'VEHICLE_HAS_ACTIVE_ORDER',
        message: 'Vehicle already has active order WO-2026-0007',
        orderId: 'wo-live',
        orderNumber: 'WO-2026-0007',
        internalNote: 'not for the client',
      }),
    ).toEqual({ orderId: 'wo-live', orderNumber: 'WO-2026-0007' });
  });

  it('AUT-1893: forwards the order of an already accepted booking request, and nothing for an expired one', () => {
    expect(
      pickClientSafeHttpErrorDetails({
        code: 'ONLINE_BOOKING_REQUEST_ACCEPTED',
        orderId: 'wo-1',
        orderNumber: 'WO-2026-0001',
        internalNote: 'not for the client',
      }),
    ).toEqual({ orderId: 'wo-1', orderNumber: 'WO-2026-0001' });
    expect(
      CLIENT_SAFE_HTTP_ERROR_CODES.has('ONLINE_BOOKING_REQUEST_EXPIRED'),
    ).toBe(true);
    expect(
      pickClientSafeHttpErrorDetails({
        code: 'ONLINE_BOOKING_REQUEST_EXPIRED',
        orderId: 'x',
      }),
    ).toEqual({});
  });

  it('AUT-2330: forwards only the scalar vehicle fields of an owner-mismatch conflict', () => {
    expect(
      pickClientSafeHttpErrorStructuredDetails({
        code: 'ONLINE_BOOKING_VEHICLE_OWNER_MISMATCH',
        vehicle: {
          id: 'v1',
          plate: 'W-1',
          label: 'VW Golf',
          ownerName: 'Max Mustermann',
          customer_id: 'secret',
        },
      }),
    ).toEqual({
      vehicle: {
        id: 'v1',
        plate: 'W-1',
        label: 'VW Golf',
        ownerName: 'Max Mustermann',
      },
    });
    expect(
      pickClientSafeHttpErrorStructuredDetails({
        code: 'ONLINE_BOOKING_VEHICLE_OWNER_MISMATCH',
        vehicle: 'x',
      }),
    ).toEqual({});
  });

  it('keeps a value from params when a non-nullable detail is null at the top level', () => {
    expect(
      pickClientSafeHttpErrorParams({
        code: 'VEHICLE_HAS_ACTIVE_ORDER',
        message: 'Vehicle already has active order WO-2026-0007',
        orderId: null,
        params: { orderId: 'wo-7' },
      }),
    ).toEqual({ orderId: 'wo-7' });
  });

  it('drops a null non-nullable detail when there is no nested value', () => {
    expect(
      pickClientSafeHttpErrorParams({
        code: 'VEHICLE_HAS_ACTIVE_ORDER',
        orderId: null,
      }),
    ).toEqual({});
  });

  it('lists the estimate send gates the advisor dialog maps to German copy', () => {
    for (const code of [
      'ESTIMATE_NOT_DRAFT',
      'ESTIMATE_NO_LINES',
      'ESTIMATE_CUSTOMER_REQUIRED',
      'ESTIMATE_CUSTOMER_INCOMPLETE',
      'SELLER_IDENTITY_INCOMPLETE',
      'WORKSHOP_ORDER_NOT_ESTIMATABLE',
      'ESTIMATE_ROLE_FORBIDDEN',
    ]) {
      expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
    }
  });

  it('lists the Gewährleistung shortening codes so the sale form can point at the Verkürzung field', () => {
    for (const code of [
      'GEWAEHRLEISTUNG_FIRST_REGISTRATION_REQUIRED',
      'GEWAEHRLEISTUNG_SHORTENING_VEHICLE_TOO_NEW',
      'GEWAEHRLEISTUNG_SHORTENING_REQUIRES_CONSUMER',
    ]) {
      expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
    }
  });

  it('lists the tyre measurement codes and forwards only the failing wheel position', () => {
    for (const code of [
      'TYRE_DOT_FUTURE_DATE',
      'TYRE_DOT_INVALID_FORMAT',
      'TYRE_DOT_INVALID_WEEK',
      'TYRE_EVALUATION_DATE_INVALID',
      'TYRE_MEASUREMENT_EVENT_INVALID',
      'TYRE_MEASUREMENT_MEDIA_INVALID',
      'TYRE_MEASUREMENT_NOT_FOUND',
      'TYRE_MEASUREMENT_ORDER_MISMATCH',
      'TYRE_MEASUREMENT_PARENT_NOT_FOUND',
      'TYRE_MEASUREMENT_VEHICLE_REQUIRED',
      'TYRE_THRESHOLDS_INVALID',
      'TYRE_TREAD_INVALID',
    ]) {
      expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
    }
    expect(
      pickClientSafeHttpErrorParams({
        code: 'TYRE_DOT_INVALID_WEEK',
        position: 'FL',
        dot: '0020',
      }),
    ).toEqual({ position: 'FL' });
  });

  it('AUT-4281: forwards only the record IDs and text names of an unprintable field', () => {
    expect(
      pickClientSafeHttpErrorStructuredDetails({
        code: 'CUSTOM_FIELD_PRINT_UNSUPPORTED_CHARACTERS',
        printTexts: ['label_en'],
        printRecords: [{ id: 'v-1', value: 'geheim' }, { value: 'x' }],
      }),
    ).toEqual({ printTexts: ['label_en'], printRecords: [{ id: 'v-1' }] });
  });

  it('forwards no detail fields for codes outside the allowlist', () => {
    expect(
      pickClientSafeHttpErrorDetails({
        code: 'SOMETHING_ELSE',
        orderId: 'wo-live',
      }),
    ).toEqual({});
  });

  it('forwards the live apply lease for IMPORT_APPLY_IN_PROGRESS', () => {
    const leaseExpiresAt = '2026-10-28T12:00:00.000Z';
    expect(
      pickClientSafeHttpErrorParams({
        code: 'IMPORT_APPLY_IN_PROGRESS',
        message: 'Import job is already being applied',
        leaseExpiresAt,
        internalNote: 'not for the client',
      }),
    ).toEqual({ leaseExpiresAt });
  });

  it('forwards an explicit null lease for IMPORT_APPLY_IN_PROGRESS', () => {
    expect(
      pickClientSafeHttpErrorParams({
        code: 'IMPORT_APPLY_IN_PROGRESS',
        message: 'Import job is already being applied',
        leaseExpiresAt: null,
      }),
    ).toEqual({ leaseExpiresAt: null });
  });

  it('omits the apply lease when the body has no lease field', () => {
    expect(
      pickClientSafeHttpErrorParams({
        code: 'IMPORT_APPLY_IN_PROGRESS',
        message: 'Import job is already being applied',
      }),
    ).toEqual({});
  });

  it('forwards sanitized field_issues for listing readiness errors', () => {
    expect(
      pickClientSafeHttpErrorStructuredDetails({
        code: 'VEHICLE_LISTING_NOT_READY',
        field_issues: [
          {
            field: 'price_gross_eur',
            code: 'LISTING_PRICE_REQUIRED',
            message: 'internal copy',
          },
          { field: 123 },
        ],
      }),
    ).toEqual({
      field_issues: [
        { field: 'price_gross_eur', code: 'LISTING_PRICE_REQUIRED' },
      ],
    });
  });

  it.each(['CUSTOMER_IDENTITY_INCOMPLETE', 'ESTIMATE_CUSTOMER_INCOMPLETE'])(
    'forwards only stable missingFields keys for %s (AUT-2461)',
    (code) => {
      expect(
        pickClientSafeHttpErrorStructuredDetails({
          code,
          customerId: 'cust-1',
          missingFields: ['address_street', 'address_zip', 'Bad Key', 7],
        }),
      ).toEqual({ missingFields: ['address_street', 'address_zip'] });
    },
  );

  it('forwards the customer id of an incomplete estimate customer for the link (AUT-2532)', () => {
    expect(
      pickClientSafeHttpErrorParams({
        code: 'ESTIMATE_CUSTOMER_INCOMPLETE',
        customerId: 'cust-1',
        missingFields: ['address_street'],
      }),
    ).toEqual({ customerId: 'cust-1' });
  });

  it.each([
    ['SALES_ORDER_ITEM_QUANTITY_INVALID', 'quantity'],
    ['SALES_ORDER_ITEM_PRICE_NEGATIVE', 'unit_price'],
    ['SALES_ORDER_ITEM_DESCRIPTION_REQUIRED', 'description'],
  ])(
    'forwards line position and field_issues for %s (AUT-2377)',
    (code, field) => {
      const body = {
        code,
        line: '2',
        field_issues: [{ field: `items.1.${field}`, code }],
        message: [`items.1.${field} is invalid`],
      };

      expect(pickClientSafeHttpErrorParams(body)).toEqual({ line: '2' });
      expect(pickClientSafeHttpErrorStructuredDetails(body)).toEqual({
        field_issues: [{ field: `items.1.${field}`, code }],
      });
    },
  );
});

describe('client-safe allowlist parity', () => {
  it('pins every import code scanned from the import/ sources to the allowlist', () => {
    const codes = clientFacingImportCodes();

    expect(codes).toEqual([
      'IMPORT_AMBIGUOUS_NUMBER_FORMAT',
      'IMPORT_AMBIGUOUS_VENDOR',
      'IMPORT_APPLY_FAILED',
      'IMPORT_APPLY_INTERRUPTED',
      'IMPORT_APPLY_IN_PROGRESS',
      'IMPORT_ARTICLE_NOT_FOUND',
      'IMPORT_ARTICLE_NO_AMBIGUOUS',
      'IMPORT_BRAND_CONFLICT',
      'IMPORT_CORE_PART_PENDING_TAX_REVIEW',
      'IMPORT_COST_PRICE_TOO_PRECISE',
      'IMPORT_CSV_UNCLOSED_QUOTE',
      'IMPORT_CUSTOMER_ANONYMIZED',
      'IMPORT_CUSTOMER_ERASED',
      'IMPORT_CUSTOMER_GDPR_INACTIVE',
      'IMPORT_CUSTOMER_MATCH_AMBIGUOUS',
      'IMPORT_CUTOVER_DATE_CONFLICT',
      'IMPORT_DESCRIPTION_REQUIRED',
      'IMPORT_DESCRIPTION_TOO_LONG',
      'IMPORT_DIRECT_UPLOAD_CONTENT_TYPE',
      'IMPORT_DIRECT_UPLOAD_INVALID',
      'IMPORT_DIRECT_UPLOAD_NOT_FOUND',
      'IMPORT_DIRECT_UPLOAD_TOO_LARGE',
      'IMPORT_DUPLICATE_ACCOUNT_NUMBER_IN_FILE',
      'IMPORT_DUPLICATE_ARTICLE_NO_IN_FILE',
      'IMPORT_DUPLICATE_CODE_IN_FILE',
      'IMPORT_DUPLICATE_EXTERNAL_ID_IN_FILE',
      'IMPORT_DUPLICATE_SKU_IN_FILE',
      'IMPORT_DUPLICATE_VALUE',
      'IMPORT_EAN_EXCEL_NOTATION',
      'IMPORT_EMPTY_FILE',
      'IMPORT_FILE_BRAND_NOT_FOUND',
      'IMPORT_FILE_BRAND_REQUIRED',
      'IMPORT_FILE_TOO_LARGE',
      'IMPORT_GROUP_TOO_LARGE',
      'IMPORT_INVALID_BOOLEAN',
      'IMPORT_INVALID_COST_PRICE',
      'IMPORT_INVALID_CUTOVER_DATE',
      'IMPORT_INVALID_EAN',
      'IMPORT_INVALID_ENCODING',
      'IMPORT_INVALID_ENTITY_TYPE',
      'IMPORT_INVALID_FIXED_PRICE',
      'IMPORT_INVALID_HOURLY_RATE',
      'IMPORT_INVALID_INTERNAL_COST',
      'IMPORT_INVALID_MAPPING',
      'IMPORT_INVALID_PRICE_PER',
      'IMPORT_INVALID_RETAIL_PRICE',
      'IMPORT_INVALID_SOURCE_KEY',
      'IMPORT_INVALID_STANDARD_AW',
      'IMPORT_INVALID_SUPPORTED_BRANDS',
      'IMPORT_JOB_ALREADY_APPLIED',
      'IMPORT_JOB_ALREADY_UNDONE',
      'IMPORT_JOB_BUSY',
      'IMPORT_JOB_CONFLICT',
      'IMPORT_JOB_EXPIRED',
      'IMPORT_JOB_NOT_FOUND',
      'IMPORT_JOB_NOT_UNDOABLE',
      'IMPORT_JOB_PURGED',
      'IMPORT_JOB_STALE',
      'IMPORT_JOB_UNDO_FAILED',
      'IMPORT_LABOR_CODE_CONFLICT',
      'IMPORT_LABOR_CODE_OTHER_MAKE',
      'IMPORT_LABOR_CODE_REQUIRED',
      'IMPORT_LABOR_DESCRIPTION_REQUIRED',
      'IMPORT_LABOR_FITMENT_MAKE_MODEL_REQUIRED',
      'IMPORT_LABOR_FITMENT_OVERLAP',
      'IMPORT_MAPPING_PROFILE_EXISTS',
      'IMPORT_NATURAL_KEY_CONFLICT',
      'IMPORT_OLDER_SNAPSHOT_REQUIRES_CONFIRMATION',
      'IMPORT_OPEN_ITEM_SNAPSHOT_HAS_ERRORS',
      'IMPORT_PART_BRAND_UNCONFIRMED',
      'IMPORT_PART_BRAND_UNKNOWN',
      'IMPORT_PART_HISTORY_AFTER_CUTOVER',
      'IMPORT_PART_HISTORY_NO_CUTOVER',
      'IMPORT_PART_MONTH_DUPLICATE',
      'IMPORT_PART_MONTH_TOO_OLD',
      'IMPORT_PART_NAME_REQUIRED',
      'IMPORT_PART_NAME_TOO_LONG',
      'IMPORT_PART_NUMBER_TAKEN',
      'IMPORT_PART_OTHER_BRAND',
      'IMPORT_PART_SITE_DUPLICATE',
      'IMPORT_PART_SITE_UNKNOWN_SITE',
      'IMPORT_PRICE_BELOW_COST',
      'IMPORT_PRICE_JUMP_REQUIRES_ACCEPTANCE',
      'IMPORT_PRICE_LOSS_REQUIRES_ACCEPTANCE',
      'IMPORT_PRICE_NO_MARKUP',
      'IMPORT_REFERENCE_INVALID',
      'IMPORT_ROW_BRAND_MISSING',
      'IMPORT_ROW_LIMIT_EXCEEDED',
      'IMPORT_ROW_STALE',
      'IMPORT_RRP_UNREADABLE',
      'IMPORT_SKU_REQUIRED',
      'IMPORT_SKU_TOO_LONG',
      'IMPORT_SNAPSHOT_NOT_CURRENT',
      'IMPORT_SNAPSHOT_NO_PREVIOUS',
      'IMPORT_SNAPSHOT_REPLACEMENT_REQUIRES_CONFIRMATION',
      'IMPORT_SOURCE_ALREADY_EXISTS',
      'IMPORT_SOURCE_NOT_FOUND',
      'IMPORT_STORAGE_UNAVAILABLE',
      'IMPORT_SUPERSESSION_CYCLE',
      'IMPORT_SUPPLIER_ARTICLE_NO_REQUIRED',
      'IMPORT_SUPPLIER_ARTICLE_NO_TOO_LONG',
      'IMPORT_SUPPLIER_VENDOR_REQUIRED',
      'IMPORT_TYRE_AMBIGUOUS_BIN',
      'IMPORT_TYRE_BIN_LABEL_ONLY',
      'IMPORT_TYRE_INCOMPLETE_DATA',
      'IMPORT_TYRE_MIXED_SEASONS',
      'IMPORT_TYRE_RETURNED_HISTORY_DISABLED',
      'IMPORT_TYRE_RETURNED_OLDER_THAN_12_MONTHS',
      'IMPORT_TYRE_STATUS_NOT_IN_SCOPE',
      'IMPORT_TYRE_UNKNOWN_BIN',
      'IMPORT_TYRE_UNKNOWN_SITE',
      'IMPORT_UNIT_REQUIRED',
      'IMPORT_UNKNOWN_BRAND',
      'IMPORT_UNKNOWN_OPTIONS',
      'IMPORT_UNKNOWN_REVENUE_GROUP',
      'IMPORT_UNKNOWN_SOURCE',
      'IMPORT_UNKNOWN_SUPERSESSION_TARGET',
      'IMPORT_UNKNOWN_UNIT',
      'IMPORT_UNKNOWN_VENDOR',
      'IMPORT_VALUE_NOT_ALLOWED',
      'IMPORT_VENDOR_BANK_NOT_CHANGED',
      'IMPORT_VENDOR_NAME_REQUIRED',
      'IMPORT_VENDOR_PART_NO_WITHOUT_VENDOR',
      'IMPORT_VENDOR_SAME_IBAN',
      'IMPORT_VENDOR_SAME_NAME',
      'IMPORT_VENDOR_SAME_VAT_ID',
      'IMPORT_VENDOR_SKONTO_INCOMPLETE',
      'IMPORT_VENDOR_SKONTO_WINDOW_TOO_LONG',
      'IMPORT_ZERO_COST',
      'PRICE_JUMP_EXCEEDED',
      'RRP_MISSING_FOR_MARGIN_RULE',
    ]);
    for (const code of codes) {
      expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
    }
  });

  it('forwards every thrown CUSTOM_FIELD_* code and publishes nothing else under that prefix', () => {
    const thrown = thrownCustomFieldCodes();
    const allowlisted = [...CLIENT_SAFE_HTTP_ERROR_CODES]
      .filter((code) => code.startsWith('CUSTOM_FIELD_'))
      .sort();
    const publicCodes = readWebPublicErrorCodes();

    expect(thrown).toEqual([
      'CUSTOM_FIELD_ART9_BLOCKED',
      'CUSTOM_FIELD_ART9_CONFIRMATION_REQUIRED',
      'CUSTOM_FIELD_FILTER_INVALID',
      'CUSTOM_FIELD_FILTER_REQUIRES_CURSOR',
      'CUSTOM_FIELD_KEY_CONFLICT',
      'CUSTOM_FIELD_KEY_INVALID',
      'CUSTOM_FIELD_KEY_RESERVED',
      'CUSTOM_FIELD_LIMIT_EXCEEDED',
      'CUSTOM_FIELD_NOT_FOUND',
      'CUSTOM_FIELD_NUMBER_INVALID',
      'CUSTOM_FIELD_PRINT_CHOICE_REQUIRED',
      'CUSTOM_FIELD_PRINT_LIMIT_EXCEEDED',
      'CUSTOM_FIELD_PRINT_UNSUPPORTED_CHARACTERS',
      'CUSTOM_FIELD_PURPOSE_REQUIRED',
      'CUSTOM_FIELD_REORDER_INVALID',
      'CUSTOM_FIELD_SELECT_OPTIONS_REQUIRED',
      'CUSTOM_FIELD_UNKNOWN_OR_ARCHIVED',
      'CUSTOM_FIELD_VALUE_INVALID',
      'CUSTOM_FIELD_VERSION_CONFLICT',
    ]);
    expect(allowlisted).toEqual(thrown);
    expect(thrown.filter((code) => !publicCodes.has(code))).toEqual([]);
  });

  it('publishes every allowlisted code to the web app with German and English copy', () => {
    const publicCodes = readWebPublicErrorCodes();
    const de = readLocaleErrorTexts('de');
    const en = readLocaleErrorTexts('en');

    const unpublished: string[] = [];
    const untranslated: string[] = [];
    for (const code of CLIENT_SAFE_HTTP_ERROR_CODES) {
      if (!publicCodes.has(code)) {
        unpublished.push(code);
      }
      if (!de[code]?.trim() || !en[code]?.trim()) {
        untranslated.push(code);
      }
    }

    expect(unpublished).toEqual([]);
    expect(untranslated).toEqual([]);
  });

  // Regression (AUT-1103): missing from CLIENT_SAFE_HTTP_ERROR_CODES caused wire code HTTP_400 on multi-LE tenants.
  it('allowlists and publishes COMMUNICATION_CONTROLLER_REQUIRED', () => {
    expect(
      CLIENT_SAFE_HTTP_ERROR_CODES.has('COMMUNICATION_CONTROLLER_REQUIRED'),
    ).toBe(true);
    expect(
      readWebPublicErrorCodes().has('COMMUNICATION_CONTROLLER_REQUIRED'),
    ).toBe(true);
  });

  // Regression (AUT-741): missing from CLIENT_SAFE_HTTP_ERROR_CODES caused 503 masking to "Something went wrong (ref: ...)".
  it('allowlists and publishes LANDING_DEMO_EMAIL_LINK_PROVIDER_DISABLED', () => {
    expect(
      CLIENT_SAFE_HTTP_ERROR_CODES.has(
        'LANDING_DEMO_EMAIL_LINK_PROVIDER_DISABLED',
      ),
    ).toBe(true);
    expect(
      readWebPublicErrorCodes().has(
        'LANDING_DEMO_EMAIL_LINK_PROVIDER_DISABLED',
      ),
    ).toBe(true);
  });
});

describe('PURCHASE_RECEIPT_EXCEEDS_REMAINING (AUT-1560)', () => {
  it('forwards the part number and open remainder to the client', () => {
    expect(
      pickClientSafeHttpErrorParams({
        code: 'PURCHASE_RECEIPT_EXCEEDS_REMAINING',
        message: 'ignored',
        sku: 'SKU-1',
        remaining: '8',
      }),
    ).toEqual({ sku: 'SKU-1', remaining: '8' });
  });
});

// AUT-2261: a public registry code missing from the allowlist reaches the client as HTTP_<status>.
describe('registry and allowlist consistency (AUT-2261)', () => {
  it('lists every public registry code in CLIENT_SAFE_HTTP_ERROR_CODES and vice versa', () => {
    const publicCodes = new Set(listPublicWireErrorCodes());
    const missingFromAllowlist = [...publicCodes].filter(
      (code) => !CLIENT_SAFE_HTTP_ERROR_CODES.has(code),
    );
    const missingFromRegistry = [...CLIENT_SAFE_HTTP_ERROR_CODES].filter(
      (code) => !publicCodes.has(code),
    );

    expect(missingFromAllowlist).toEqual([]);
    expect(missingFromRegistry).toEqual([]);
  });

  // Independent of the registry (the allowlist is derived from it): every domain code that a
  // service throws through an HTTP exception must be allowlisted, unless it is a known internal gap.
  it('allowlists every thrown domain code except the reviewed internal baseline', () => {
    const unlisted = [
      ...thrownDomainCodes().filter(
        (code) => !CLIENT_SAFE_HTTP_ERROR_CODES.has(code),
      ),
    ].sort();

    const reviewedInternal = readReviewedInternalBaseline();

    expect(unlisted.filter((code) => !reviewedInternal.has(code))).toEqual([]);
  });

  // AUT-2677: a translated code that the API throws but the filter drops reaches the client as HTTP_400. Covers both
  // `code: 'X'` literals and `export const X_CODE = 'X'` constants (e.g. the CO2 range codes).
  it('lists every thrown code that locales/de/errors.json translates, except the reviewed internal baseline', () => {
    const thrown = new Set<string>(thrownDomainCodes());
    const constants = new Map<string, string>();
    const sources: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = resolve(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (
          entry.name.endsWith('.ts') &&
          !/\.(spec|test)\.ts$/.test(entry.name)
        ) {
          const source = readFileSync(full, 'utf8');
          sources.push(source);
          for (const m of source.matchAll(
            /export const ([A-Z0-9_]+_CODE)\s*=\s*'([A-Z][A-Z0-9_]+)'/g,
          )) {
            constants.set(m[1], m[2]);
          }
        }
      }
    };
    walk(API_SRC_ROOT);
    // A constant counts as thrown when a source that builds HTTP exceptions references it.
    for (const [name, value] of constants) {
      // Template identifiers (e.g. PICKERL_TEMPLATE_CODE) are data, not error codes.
      if (name.endsWith('_TEMPLATE_CODE')) continue;
      if (
        sources.some(
          (source) => source.includes(name) && /Exception\(/.test(source),
        )
      ) {
        thrown.add(value);
      }
    }
    const baseline = readReviewedInternalBaseline();
    const translated = readLocaleErrorTexts('de');
    const hidden = [...thrown]
      .filter((code) => translated[code] !== undefined)
      .filter(
        (code) =>
          !CLIENT_SAFE_HTTP_ERROR_CODES.has(code) && !baseline.has(code),
      )
      .sort();
    expect(hidden).toEqual([]);
  });

  it('AUT-2677: publishes the CO2 WLTP and NEDC range codes to the web app', () => {
    for (const code of [
      'VEHICLE_CO2_WLTP_OUT_OF_RANGE',
      'VEHICLE_CO2_NEDC_OUT_OF_RANGE',
    ]) {
      expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
      expect(readWebPublicErrorCodes().has(code)).toBe(true);
      expect(readLocaleErrorTexts('de')[code]).toMatch(/CO₂/);
    }
  });

  it.each([
    'CREDIT_NOTE_REASON_REQUIRED',
    'CREDIT_DATE_IN_FUTURE',
    'CREDIT_QUANTITY_INVALID',
    'VEHICLE_VIN_INVALID',
    'ACCOUNTING_MAPPING_INCOMPLETE',
  ])('exposes %s with its real code', (code) => {
    expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(true);
    expect(readWebPublicErrorCodes().has(code)).toBe(true);
  });

  it.each(['INVALID_CODES_JSON', 'STALE_CATALOG', 'UNKNOWN_CODE'])(
    'keeps internal code %s masked',
    (code) => {
      expect(CLIENT_SAFE_HTTP_ERROR_CODES.has(code)).toBe(false);
    },
  );
});

describe('numeric limits reach the client as text (AUT-2584)', () => {
  it.each([
    ['PURCHASE_INVOICE_QTY_TOO_LARGE', { max: 99999 }, { max: '99999' }],
    [
      'PURCHASE_ORDER_UNIT_COST_TOO_LARGE',
      { max: 99999.99 },
      { max: '99999.99' },
    ],
    ['VALUE_OUT_OF_RANGE', { min: 0, max: 9999 }, { min: '0', max: '9999' }],
    ['MASTER_DATA_FIELD_TOO_LONG', { max: 60 }, { max: '60' }],
  ])('%s forwards %j', (code, body, expected) => {
    expect(pickClientSafeHttpErrorParams({ code, ...body })).toEqual(expected);
  });

  it('forwards the limit from a nested params object too and drops non-finite numbers', () => {
    expect(
      pickClientSafeHttpErrorParams({
        code: 'STOCK_QUANTITY_TOO_LARGE',
        params: { max: 99999 },
      }),
    ).toEqual({ max: '99999' });
    expect(
      pickClientSafeHttpErrorParams({
        code: 'STOCK_QUANTITY_TOO_LARGE',
        max: Number.NaN,
      }),
    ).toEqual({});
  });

  it('keeps field_issues for a too-long master-data text', () => {
    const issues = [{ field: 'name', code: 'MASTER_DATA_FIELD_TOO_LONG' }];
    expect(
      pickClientSafeHttpErrorStructuredDetails({
        code: 'MASTER_DATA_FIELD_TOO_LONG',
        field_issues: issues,
      }),
    ).toEqual({ field_issues: issues });
  });
});
