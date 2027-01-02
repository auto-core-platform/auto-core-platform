import { describe, expect, it, vi } from 'vitest';
import { SavedViewVisibility } from '@prisma/client';
import { SavedViewsService } from './saved-views.service.js';

function sharedView(listPath: string, id: string) {
  return {
    id,
    tenant_id: 't1',
    list_path: listPath,
    name: `Gemeinsam ${listPath}`,
    href: `${listPath}?q=x`,
    visibility: SavedViewVisibility.TENANT,
    owner_user_id: 'TENANT',
    createdAt: new Date('2030-01-01T00:00:00Z'),
    updatedAt: new Date('2030-01-01T00:00:00Z'),
  };
}

function build(role: string, rows: unknown[]) {
  return new SavedViewsService(
    {
      user: { findFirst: vi.fn().mockResolvedValue({ id: 'user-1' }) },
      savedView: { findMany: vi.fn().mockResolvedValue(rows) },
    } as never,
    {
      getRequiredTenantId: vi.fn().mockReturnValue('t1'),
      getAuthenticatedUser: vi.fn().mockReturnValue({ userId: 'fb-1', role }),
    } as never,
    {} as never,
  );
}

describe('shared saved views for roles without customer.read (AUT-2493)', () => {
  const rows = [
    sharedView('/customers', 'v-customers'),
    sharedView('/workshop/tyre-storage', 'v-tyre'),
  ];

  it('hides a shared customer view from TECH and keeps lists TECH may read', async () => {
    const result = await build('TECH', rows).list();
    const ids = result.data.map((view) => view.id);
    expect(ids).not.toContain('v-customers');
    expect(JSON.stringify(result)).not.toContain('/customers');
  });

  it('returns no views when TECH asks for the customer list directly', async () => {
    await expect(build('TECH', rows).list('/customers')).resolves.toEqual({
      data: [],
    });
  });

  it('keeps the shared customer view for SALES', async () => {
    const result = await build('SALES', rows).list();
    expect(result.data.map((view) => view.id)).toContain('v-customers');
  });
});
