import { describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Prisma } from '@prisma/client';
import {
  LOCKABLE_TENANT_TABLES,
  lockCatalogItems,
  lockSingleTenantTableRow,
} from './purchase-lock.helpers.js';

function createTx() {
  const queryRaw = vi.fn().mockResolvedValue([]);
  return {
    queryRaw,
    tx: { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient,
  };
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return sourceFiles(path);
    }
    return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
  });
}

describe('lockSingleTenantTableRow', () => {
  it('rejects table names outside the allowlist at compile time', () => {
    // Compile-time assertions (checked by typecheck:spec, no suppressions).
    type TableParam = Parameters<typeof lockSingleTenantTableRow>[1];
    type Assert<T extends true> = T;
    type _FreeStringRejected = Assert<string extends TableParam ? false : true>;
    type _UnknownTableRejected = Assert<
      'users' extends TableParam ? false : true
    >;
    type _KnownTableAccepted = Assert<
      'catalog_items' extends TableParam ? true : false
    >;
    const checks: [
      _FreeStringRejected,
      _UnknownTableRejected,
      _KnownTableAccepted,
    ] = [true, true, true];
    expect(checks).toEqual([true, true, true]);
  });

  it.each(LOCKABLE_TENANT_TABLES)(
    'still issues one tenant-qualified FOR UPDATE lock for %s',
    async (table) => {
      const { tx, queryRaw } = createTx();
      await lockSingleTenantTableRow(tx, table, 'tenant-1', 'row-1');
      expect(queryRaw).toHaveBeenCalledTimes(1);
      const [strings, ...values] = queryRaw.mock.calls[0] as [
        TemplateStringsArray,
        ...unknown[],
      ];
      const sql = strings.join('?');
      expect(sql).toContain('tenant_id =');
      expect(values).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ strings: [table] }),
          'tenant-1',
          expect.objectContaining({ strings: ['FOR UPDATE'] }),
        ]),
      );
    },
  );

  it('locks with the weaker strength when the caller asks for it', async () => {
    const { tx, queryRaw } = createTx();
    await lockSingleTenantTableRow(
      tx,
      'customers',
      'tenant-1',
      'row-1',
      'FOR NO KEY UPDATE',
    );
    expect(queryRaw.mock.calls[0]).toContainEqual(
      expect.objectContaining({ strings: ['FOR NO KEY UPDATE'] }),
    );
  });

  it('keeps the allowlist free of duplicates', () => {
    expect(new Set(LOCKABLE_TENANT_TABLES).size).toBe(
      LOCKABLE_TENANT_TABLES.length,
    );
  });
});

describe('lockCatalogItems (AUT-4903)', () => {
  it('locks each part once, in sorted order', async () => {
    const { tx, queryRaw } = createTx();
    await lockCatalogItems(tx, 'tenant-1', ['b', 'a', 'b']);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(queryRaw.mock.calls[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ strings: ['catalog_items'] }),
        'tenant-1',
        expect.objectContaining({ values: ['a', 'b'] }),
      ]),
    );
  });

  it('runs no query without parts', async () => {
    const { tx, queryRaw } = createTx();
    await lockCatalogItems(tx, 'tenant-1', []);
    expect(queryRaw).not.toHaveBeenCalled();
  });
});

describe('Prisma.raw table-name parameters (static check)', () => {
  it('no source file passes a free `tableName: string` into an exported helper', () => {
    const offenders = sourceFiles(
      fileURLToPath(new URL('..', import.meta.url)),
    ).filter((file) => {
      const text = readFileSync(file, 'utf8');
      return (
        text.includes('Prisma.raw(tableName)') &&
        /tableName\??:\s*string\b/.test(text)
      );
    });
    expect(offenders).toEqual([]);
  });
});
