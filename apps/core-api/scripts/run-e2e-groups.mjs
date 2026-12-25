/**
 * Suites that launch a real Chromium; CI runs them on the Playwright image and all others without a
 * browser. Finalizing a credit note or releasing an estimate renders a PDF too. Without Chromium a
 * suite fails, or it passes but waits several seconds for the retries of every render.
 */
export const browserE2eSuiteSuffixes = [
  'test/accounting-export-margin-trade-in.e2e-spec.ts',
  'test/accounting-export-readiness.e2e-spec.ts',
  'test/accounting-export.e2e-spec.ts',
  'test/credit-note-discount.e2e-spec.ts',
  'test/credit-note-margin-reduction.e2e-spec.ts',
  'test/credit-note-number-series.e2e-spec.ts',
  'test/credit-note-reversal-vehicle.e2e-spec.ts',
  'test/credit-note-reversal.e2e-spec.ts',
  'test/credit-note-stock-return.e2e-spec.ts',
  'test/invoice-branding-render.e2e-spec.ts',
  'test/invoice-line-order.e2e-spec.ts',
  'test/invoice-pdf-bundled-demo-branding.e2e-spec.ts',
  'test/legal-invoicing-credit-notes.e2e-spec.ts',
  'test/mcp.e2e-spec.ts',
  'test/open-workshop-order-import-billing.e2e-spec.ts',
  'test/playwright-browser-cold-start.e2e-spec.ts',
  'test/settlement.e2e-spec.ts',
  'test/split-invoicing.e2e-spec.ts',
  'test/tyre-receipt.e2e-spec.ts',
  'test/ui-audit-picking.e2e-spec.ts',
  'test/vehicle-purchase-reversal.e2e-spec.ts',
  'test/vehicle-sale-kaufvertrag-worker.e2e-spec.ts',
  'test/vehicle-sale-kaufvertrag.e2e-spec.ts',
  'test/vehicle-sale-reversal.e2e-spec.ts',
  'test/vehicle-sale-tax.e2e-spec.ts',
  'test/vehicle-stock-margin-credit-month.e2e-spec.ts',
  'test/vehicle-stock-sale-invoicing.e2e-spec.ts',
  'test/warranty-claim.e2e-spec.ts',
  'test/workshop-check-in-protocol.e2e-spec.ts',
  'test/workshop-credit-rebilling.e2e-spec.ts',
  'test/workshop-estimate-pdf-layout.e2e-spec.ts',
];

export function parseGroupOption(args) {
  const option = args.find(
    (arg) => arg === '--group' || arg.startsWith('--group='),
  );
  if (option === undefined) {
    return null;
  }
  const group = option.slice('--group='.length);
  if (group !== 'browser' && group !== 'api') {
    throw new RangeError(
      `Invalid ${option}: expected --group=browser or --group=api.`,
    );
  }
  return group;
}

/**
 * @param {string[]} testFiles paths from Jest listTests
 * @param {'browser' | 'api' | null} group null keeps every suite
 */
export function selectE2eGroup(
  testFiles,
  group,
  browserSuffixes = browserE2eSuiteSuffixes,
) {
  if (!group) {
    return [...testFiles];
  }
  const isBrowserSuite = (file) =>
    browserSuffixes.some((suffix) =>
      file.replaceAll('\\', '/').endsWith(`/${suffix}`),
    );
  const missing = browserSuffixes.filter(
    (suffix) =>
      !testFiles.some((file) =>
        file.replaceAll('\\', '/').endsWith(`/${suffix}`),
      ),
  );
  if (missing.length > 0) {
    throw new Error(
      `Browser E2E suites without a file on disk: ${missing.join(', ')}`,
    );
  }
  return testFiles.filter(
    (file) => isBrowserSuite(file) === (group === 'browser'),
  );
}
