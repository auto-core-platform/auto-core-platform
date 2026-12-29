import { describe, expect, it } from '@jest/globals';
import {
  loadPartSuccessors,
  successorsFirst,
} from './catalog-part-successors.js';

/** A catalog whose rows link to their successor. */
function catalog(links: Record<string, string | null>) {
  const wheres: unknown[] = [];
  const db = {
    catalogItem: {
      findMany: (args: { where: { id: { in: string[] } } }) => {
        wheres.push(args.where);
        return Promise.resolve(
          args.where.id.in.map((id) => ({
            id,
            superseded_by_id: links[id] ?? null,
          })),
        );
      },
    },
  };
  return { db: db as never, wheres };
}

describe('successors of superseded parts (AUT-4058)', () => {
  it('follows a chain to its last part, inside the tenant only', async () => {
    const { db, wheres } = catalog({ c: 'q', q: 'b', b: null });
    const found = await loadPartSuccessors(db, 'tenant-1', 'site-1', [
      { id: 'c', superseded_by_id: 'q' },
    ]);
    expect(found.get('c')?.id).toBe('b');
    expect(wheres.length).toBeGreaterThan(0);
    for (const where of wheres) {
      expect(where).toMatchObject({ tenant_id: 'tenant-1' });
    }
  });

  it('gives no successor for a loop or a part without one', async () => {
    const { db } = catalog({ c: 'q', q: 'c' });
    const found = await loadPartSuccessors(db, 'tenant-1', 'site-1', [
      { id: 'c', superseded_by_id: 'q' },
      { id: 'x', superseded_by_id: null },
    ]);
    expect(found.size).toBe(0);
  });

  it('puts the current part first, once for two old numbers', () => {
    const current = { id: 'b' };
    const ordered = successorsFirst(
      [{ id: 'c' }, { id: 'q' }, { id: 'z' }],
      new Map([
        ['c', current],
        ['q', current],
      ]),
    );
    expect(ordered.map((part) => part.id)).toEqual(['b', 'c', 'q', 'z']);
  });
});
