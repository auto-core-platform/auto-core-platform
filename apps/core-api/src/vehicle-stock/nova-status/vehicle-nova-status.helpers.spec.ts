import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { containedNovaPatch } from './vehicle-nova-status.helpers.js';

const dbWithSiteIn = (country_iso: string) =>
  ({
    site: {
      findFirst: vi.fn(async () => ({ legal_entity: { country_iso } })),
    },
  }) as never;

const stored = new Prisma.Decimal(1450);

describe('containedNovaPatch (AUT-4568)', () => {
  it('refuses an amount for a draft of a German site', async () => {
    await expect(
      containedNovaPatch(
        dbWithSiteIn('DE'),
        't',
        's',
        { contained_nova_amount: 2 },
        null,
      ),
    ).rejects.toMatchObject({ response: { code: 'CAPABILITY_UNAVAILABLE' } });
  });

  it('clears a stored amount of a draft that ends up at a German site', async () => {
    await expect(
      containedNovaPatch(dbWithSiteIn('DE'), 't', 's', {}, stored),
    ).resolves.toEqual({ contained_nova_amount: null });
  });

  it('keeps a stored amount of a draft at an Austrian site', async () => {
    await expect(
      containedNovaPatch(dbWithSiteIn('AT'), 't', 's', {}, stored),
    ).resolves.toEqual({});
  });
});
