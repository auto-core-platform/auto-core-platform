import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC_ROOT = fileURLToPath(new URL('..', import.meta.url));
const PHONE_HELPER_FILES = new Set([
  'customer/customer-phone.util.ts',
  'customer/customer-phones.ts',
]);
/** AUT-4905: they change the numbers of an existing customer, so they must keep the further ones. */
const PHONE_UPDATERS = [
  'customer/customer-phone-write.ts',
  'customer/customer-propose.ts',
  'customer/merge/customer-merge.fields.ts',
  'custom-fields/custom-fields-gdpr.service.ts',
  'import/customer-import.apply.ts',
  'import/import-undo-writer.ts',
  'online-booking/online-booking-decision.service.ts',
  'pending-action-executor/pending-action-executor.handlers.ts',
];
const PHONE_HELPER_CALL =
  /\b(?:withPhoneDigits|lockedPreferredPhoneColumns|toPhoneColumns)\s*\(/;
const CUSTOMER_WRITE_CALL =
  /\bcustomer\.(?:create|createMany|createManyAndReturn|update|updateMany|upsert)\(/g;

function balanced(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if ('({'.includes(text[i])) depth += 1;
    if (')}'.includes(text[i])) depth -= 1;
    if (depth === 0) return text.slice(open, i + 1);
  }
  return text.slice(open);
}

function findPhoneWritesWithoutHelper(source: string): string[] {
  const hits: string[] = [];
  for (const match of source.matchAll(CUSTOMER_WRITE_CALL)) {
    const args = balanced(source, match.index + match[0].length - 1);
    if (!/\bphone\s*:/.test(args)) {
      continue;
    }
    if (PHONE_HELPER_CALL.test(args)) {
      continue;
    }
    hits.push(match[0]);
  }
  return hits;
}

/** Legacy paths assign `data.phone` then pass `data` to updateMany without a `phone:` literal. */
function findUpdateManyPhoneDrift(source: string): string[] {
  if (!/\bdata\.phone\s*=/.test(source)) {
    return [];
  }
  const hits: string[] = [];
  for (const match of source.matchAll(/\bcustomer\.updateMany\(/g)) {
    const args = balanced(source, match.index + match[0].length - 1);
    if (!PHONE_HELPER_CALL.test(args)) {
      hits.push('customer.updateMany(');
    }
  }
  return hits;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : [path];
  });
}

const isScanned = (file: string) => {
  const name = relative(SRC_ROOT, file).replaceAll('\\', '/');
  return (
    name.endsWith('.ts') &&
    !/\.spec(\.support)?\.ts$/.test(name) &&
    !PHONE_HELPER_FILES.has(name)
  );
};

describe('Customer.phone write paths', () => {
  it('route phone through a phone helper on create/update data', () => {
    const offenders = sourceFiles(SRC_ROOT)
      .filter(isScanned)
      .flatMap((file) => {
        const source = readFileSync(file, 'utf8');
        const hits = [
          ...findPhoneWritesWithoutHelper(source),
          ...findUpdateManyPhoneDrift(source),
        ];
        return hits.map(
          (hit) => `${relative(SRC_ROOT, file).replaceAll('\\', '/')}: ${hit}`,
        );
      });
    expect(offenders).toEqual([]);
  });

  it.each(PHONE_UPDATERS)('%s writes the phone columns together', (file) => {
    const source = readFileSync(join(SRC_ROOT, file), 'utf8');
    expect(source).toMatch(
      /\b(?:lockedPreferredPhoneColumns|preferredPhoneColumns|toPhoneColumns)\(/,
    );
    expect(source).toMatch(/from '[./\w-]*\/customer-phones\.js'/);
  });

  it('still reports a plain phone write', () => {
    const plain = 'tx.customer.updateMany({ where, data: { phone: value } })';
    const list =
      'tx.customer.update({ where, data: { ...toPhoneColumns([{ phone: value }]) } })';
    const drift = 'data.phone = value; tx.customer.updateMany({ where, data })';

    expect(findPhoneWritesWithoutHelper(plain)).toHaveLength(1);
    expect(findPhoneWritesWithoutHelper(list)).toEqual([]);
    expect(findUpdateManyPhoneDrift(drift)).toHaveLength(1);
  });
});
