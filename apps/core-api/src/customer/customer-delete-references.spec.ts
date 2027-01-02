import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CUSTOMER_DELETE_REFERENCE_MODELS } from './customer.service.js';

/** Models whose relation to `Customer` blocks a delete: explicit `Restrict`, or a required/default relation. */
function modelsRestrictingCustomer(schema: string): string[] {
  const models = new Set<string>();
  let current = '';
  for (const line of schema.split('\n')) {
    const model = /^model (\w+) \{/.exec(line);
    if (model) current = model[1];
    const relation = /^\s+\w+\s+Customer\??\s+@relation\(/.exec(line);
    if (!relation || current === 'Customer') continue;
    const onDelete = /onDelete: (\w+)/.exec(line)?.[1];
    if (onDelete === 'SetNull' || onDelete === 'Cascade') continue;
    models.add(current);
  }
  return [...models].sort();
}

describe('customer delete reference guard (AUT-2817)', () => {
  it('handles every foreign key on customers that restricts a delete', () => {
    const schema = readFileSync(
      join(process.cwd(), 'prisma', 'schema.prisma'),
      'utf8',
    );
    expect(modelsRestrictingCustomer(schema)).toEqual(
      [...CUSTOMER_DELETE_REFERENCE_MODELS].sort(),
    );
  });
});
