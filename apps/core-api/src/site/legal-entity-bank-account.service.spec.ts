import { describe, expect, it, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { LegalEntityService } from './legal-entity.service.js';
import { LegalEntityBankAccountService } from './legal-entity-bank-account.service.js';

const IBAN = 'AT611904300234573201';

function build(opts: { other?: 'main' | 'account'; own?: boolean } = {}) {
  const prisma = {
    legalEntity: {
      count: vi.fn().mockResolvedValue(1),
      update: vi.fn(),
      findFirst: vi.fn((args: { where: { id?: unknown; iban?: string } }) => {
        if (args.where.iban) {
          // own-main lookup has a plain id, the other-owner lookup has id: { not }.
          const isOwnLookup = typeof args.where.id === 'string';
          if (isOwnLookup)
            return Promise.resolve(opts.own ? { id: 'le-1' } : null);
          return Promise.resolve(opts.other === 'main' ? { id: 'le-2' } : null);
        }
        return Promise.resolve({ id: 'le-1' });
      }),
    },
    legalEntityBankAccount: {
      findFirst: vi
        .fn()
        .mockResolvedValue(opts.other === 'account' ? { id: 'a-9' } : null),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi
        .fn()
        .mockResolvedValue({ id: 'a-1', iban: IBAN, label: 'Bank' }),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const tenantContext = {
    getAuthenticatedUser: () => ({ role: 'ADMIN' }),
    getTenantId: () => Promise.resolve('tenant-1'),
  };
  return {
    prisma,
    service: new LegalEntityBankAccountService(
      prisma as never,
      tenantContext as never,
    ),
  };
}

describe('LegalEntityBankAccountService (AUT-2922)', () => {
  it('stores a compact upper-case IBAN with tenant_id', async () => {
    const { service, prisma } = build();
    await service.add('le-1', {
      iban: 'at61 1904 3002 3457 3201',
      label: ' Bank ',
    });
    expect(prisma.legalEntityBankAccount.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          tenant_id: 'tenant-1',
          legal_entity_id: 'le-1',
          iban: IBAN,
          label: 'Bank',
        },
      }),
    );
  });

  it('never touches the main IBAN of the legal entity (invoice IBAN)', async () => {
    const { service, prisma } = build();
    await service.add('le-1', { iban: IBAN });
    expect(prisma.legalEntity.update).not.toHaveBeenCalled();
  });

  it('rejects an invalid IBAN', async () => {
    const { service } = build();
    await expect(service.add('le-1', { iban: 'AT00' })).rejects.toMatchObject({
      response: { code: 'LEGAL_ENTITY_BANK_ACCOUNT_IBAN_INVALID' },
    });
  });

  it.each(['main', 'account'] as const)(
    'reports a conflict at save time when another entity has it as %s',
    async (other) => {
      const { service, prisma } = build({ other });
      await expect(service.add('le-1', { iban: IBAN })).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(prisma.legalEntityBankAccount.create).not.toHaveBeenCalled();
    },
  );

  it('rejects the main IBAN of the same entity as additional account', async () => {
    const { service } = build({ own: true });
    await expect(service.add('le-1', { iban: IBAN })).rejects.toMatchObject({
      response: { code: 'LEGAL_ENTITY_IBAN_IN_USE' },
    });
  });

  it('removes only inside tenant and entity, 404 otherwise', async () => {
    const { service, prisma } = build();
    await service.remove('le-1', 'a-1');
    expect(prisma.legalEntityBankAccount.deleteMany).toHaveBeenCalledWith({
      where: { id: 'a-1', tenant_id: 'tenant-1', legal_entity_id: 'le-1' },
    });
    prisma.legalEntityBankAccount.deleteMany.mockResolvedValueOnce({
      count: 0,
    });
    await expect(service.remove('le-1', 'x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('LegalEntityService IBAN conflict on save (AUT-2922)', () => {
  const tenantContext = {
    getAuthenticatedUser: () => ({ role: 'OWNER' }),
    getTenantId: () => Promise.resolve('tenant-1'),
  };
  const entity = {
    id: 'le-1',
    tenant_id: 'tenant-1',
    name: 'Test GmbH',
    country_iso: 'AT',
    is_active: true,
    rksv_mode: 'OFF',
    iban: 'AT022050302101023600',
    address_street: null,
    address_line2: null,
    address_zip: null,
    address_city: null,
    tax_number: null,
    vat_id: null,
    bic: null,
    bank_name: null,
    email: null,
    phone: null,
    registration_number: null,
    registration_court: null,
    representatives: null,
    payment_terms_days: 14,
    payment_terms_text: null,
  };

  function build(ownerOfNewIban: boolean) {
    const update = vi.fn().mockResolvedValue({ ...entity, iban: IBAN });
    const deleteMany = vi.fn().mockResolvedValue({ count: 0 });
    const tx = {
      legalEntity: { update },
      legalEntityBankAccount: { deleteMany },
    };
    const prisma = {
      legalEntity: {
        findFirst: vi.fn((args: { where: { iban?: string } }) =>
          Promise.resolve(
            args.where.iban ? (ownerOfNewIban ? { id: 'le-2' } : null) : entity,
          ),
        ),
      },
      legalEntityBankAccount: { findFirst: vi.fn().mockResolvedValue(null) },
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    return {
      update,
      deleteMany,
      service: new LegalEntityService(prisma as never, tenantContext as never),
    };
  }

  it('answers 409 when the new IBAN belongs to another legal entity', async () => {
    const { service, update } = build(true);
    await expect(
      service.updateLegalEntity('le-1', { iban: IBAN }),
    ).rejects.toMatchObject({
      response: { code: 'LEGAL_ENTITY_IBAN_IN_USE' },
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('changes the main IBAN and drops the same IBAN from the additional accounts', async () => {
    const { service, update, deleteMany } = build(false);
    await service.updateLegalEntity('le-1', { iban: IBAN });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ iban: IBAN }),
      }),
    );
    expect(deleteMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', legal_entity_id: 'le-1', iban: IBAN },
    });
  });
});
