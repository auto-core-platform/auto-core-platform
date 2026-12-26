import { createHash, randomInt, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { CashRegister, GermanTseUnit, Prisma } from '@prisma/client';
import {
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  resolveSecretKek,
  secretEnvelopeContext,
} from '../../common/crypto/secret-envelope.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  tseExportPending,
  tseNotConfigured,
  tseRejected,
} from './german-setup.errors.js';
import {
  GERMAN_TSE_PROVIDER,
  TseProviderError,
  type GermanTseProvider,
  type TseExport,
  type TseRegisterRef,
} from './german-tse.types.js';

const ENVELOPE_PREFIX = 'german-tse-unit';

export type TseUnitSecrets = { adminPin: string; adminPuk?: string };

function requireKek(): Buffer {
  const kek = resolveSecretKek();
  if (!kek) throw tseNotConfigured();
  return kek;
}

function context(unit: GermanTseUnit): string {
  return secretEnvelopeContext(ENVELOPE_PREFIX, unit.tenant_id, unit.id);
}

/** The TSS of a site: its id, its secrets and its last export (AUT-4687). */
@Injectable()
export class GermanTseUnitService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(GERMAN_TSE_PROVIDER)
    private readonly tse: GermanTseProvider,
  ) {}

  find(register: Pick<CashRegister, 'tenant_id' | 'provider_unit_id'>) {
    return this.prisma.germanTseUnit.findFirst({
      where: {
        tenant_id: register.tenant_id,
        provider_tss_id: register.provider_unit_id ?? '',
      },
    });
  }

  /**
   * Puts the register on the unit of its site and stores every id before the first provider call.
   * The caller holds the site lock, so two registers never create two units.
   */
  async attach(
    tx: Prisma.TransactionClient,
    register: CashRegister,
  ): Promise<void> {
    if (register.provider_unit_id) return;
    const site = {
      tenant_id: register.tenant_id,
      site_id: register.site_id,
      env: register.env,
    };
    const unit =
      (await tx.germanTseUnit.findFirst({
        where: { ...site, retiring_at: null },
      })) ??
      (await tx.germanTseUnit.create({
        data: { ...site, provider_tss_id: randomUUID() },
      }));
    await tx.cashRegister.updateMany({
      where: {
        id: register.id,
        tenant_id: register.tenant_id,
        provider_unit_id: null,
      },
      data: {
        provider_unit_id: unit.provider_tss_id,
        provider_register_id: randomUUID(),
        // The key pair of the company for this environment; the server resolves it.
        secret_ref: `sign-de:${register.env}:${register.legal_entity_id}`,
      },
    });
  }

  /** The stored secrets; the admin PIN is chosen and stored on the first use. */
  async secrets(unit: GermanTseUnit): Promise<TseUnitSecrets> {
    if (unit.secrets_envelope) return this.open(unit);
    const kek = requireKek();
    const adminPin = String(randomInt(10 ** 10)).padStart(10, '0');
    await this.prisma.germanTseUnit.updateMany({
      where: {
        id: unit.id,
        tenant_id: unit.tenant_id,
        secrets_envelope: null,
      },
      data: {
        secrets_envelope: encryptSecretEnvelope(
          JSON.stringify({ adminPin }),
          context(unit),
          kek,
        ),
      },
    });
    return this.open(await this.reload(unit));
  }

  /** The PUK is shown once, so it is stored before the setup goes on. */
  async keepAdminPuk(
    unit: GermanTseUnit,
    secrets: TseUnitSecrets,
    adminPuk: string,
  ): Promise<void> {
    await this.prisma.germanTseUnit.updateMany({
      where: { id: unit.id, tenant_id: unit.tenant_id },
      data: {
        secrets_envelope: encryptSecretEnvelope(
          JSON.stringify({ ...secrets, adminPuk }),
          context(unit),
          requireKek(),
        ),
      },
    });
  }

  /**
   * Stores the complete TSE export once. The provider prepares it in the background, so this
   * answers "not ready" until a later call finds the file.
   */
  async storeExport(ref: TseRegisterRef, unit: GermanTseUnit): Promise<void> {
    if (unit.export_sha256) return;
    const where = { id: unit.id, tenant_id: unit.tenant_id };
    await this.prisma.germanTseUnit.updateMany({
      where: { ...where, export_id: null },
      data: { export_id: randomUUID() },
    });
    const exportId = (await this.reload(unit)).export_id!;
    const found = await this.fetch(ref, exportId);
    if (!found) await this.tse.requestExport(ref, exportId);
    if (found?.state === 'ERROR' || found?.state === 'CANCELLED') {
      // A failed export is never retried under its id.
      await this.prisma.germanTseUnit.updateMany({
        where,
        data: { export_id: null },
      });
      throw tseRejected();
    }
    if (!found?.file) throw tseExportPending();
    await this.prisma.germanTseUnit.updateMany({
      where: { ...where, export_sha256: null },
      data: {
        export_content: new Uint8Array(found.file),
        export_sha256: createHash('sha256').update(found.file).digest('hex'),
      },
    });
  }

  /** `null` when the provider does not know the export yet. */
  private async fetch(
    ref: TseRegisterRef,
    exportId: string,
  ): Promise<TseExport | null> {
    try {
      return await this.tse.fetchExport(ref, exportId);
    } catch (error) {
      if (error instanceof TseProviderError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  private open(unit: GermanTseUnit): TseUnitSecrets {
    return JSON.parse(
      decryptSecretEnvelope(
        unit.secrets_envelope!,
        context(unit),
        requireKek(),
      ),
    ) as TseUnitSecrets;
  }

  private reload(unit: GermanTseUnit) {
    return this.prisma.germanTseUnit.findFirstOrThrow({
      where: { id: unit.id, tenant_id: unit.tenant_id },
    });
  }
}
