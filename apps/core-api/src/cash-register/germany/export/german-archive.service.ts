import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  CashClosingExportState,
  GermanArchiveKind,
  GermanArchiveState,
  LegalEntityCountry,
  type CashRegister,
  type GermanRegisterArchive,
  type GermanTseUnit,
  type Prisma,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service.js';
import {
  viennaDayEnd,
  viennaDayStart,
} from '../../austria/register-periods.js';
import { BOOKED_STATES } from '../../movements/cash-balance.js';
import { tseRef } from '../../payment/register-tse.js';
import {
  closingsNotTransferred,
  tseExportPending,
} from '../german-setup.errors.js';
import {
  GERMAN_TSE_PROVIDER,
  TseProviderError,
  type GermanTseProvider,
  type TseExport,
  type TseRegisterRef,
} from '../german-tse.types.js';
import {
  ClosingTransferService,
  dsfinvkRef,
} from './closing-transfer.service.js';
import {
  DsfinvkError,
  GERMAN_DSFINVK_PROVIDER,
  type GermanDsfinvkProvider,
} from './dsfinvk.types.js';
import {
  germanDay,
  LAST_WAITING_DAY,
  monthBefore,
  monthDays,
  providerDataFrom,
} from './german-archive.periods.js';

export type ArchiveFailure =
  | 'NOT_CONFIGURED'
  | 'UNAVAILABLE'
  | 'REJECTED'
  | 'EXPORT_FAILED'
  | 'CLOSINGS_NOT_TRANSFERRED';

/** A monthly archive that failed is asked for again after this long. */
const RETRY_MS = 60 * 60_000;

/** A closing that is younger than this is still on its way. */
const TRANSFER_GRACE_MS = 60 * 60_000;

type Answer = { file: Buffer } | { failed: true } | null;

function failureOf(error: unknown): ArchiveFailure {
  if (error instanceof TseProviderError) {
    if (error.kind === 'not_configured') return 'NOT_CONFIGURED';
    return error.kind === 'unavailable' ? 'UNAVAILABLE' : 'REJECTED';
  }
  if (error instanceof DsfinvkError) {
    if (error.kind === 'not_configured') return 'NOT_CONFIGURED';
    return error.kind === 'unavailable' ? 'UNAVAILABLE' : 'REJECTED';
  }
  throw error;
}

/** The first instant of a German calendar day; Berlin and Vienna share their clock. */
const dayStart = (day: string) => viennaDayStart(day);

/**
 * AUT-4495: TSE export and DSFinV-K file, kept with a checksum. Both are prepared by the provider
 * in the background, so a row stays REQUESTED until a later step finds the file.
 */
@Injectable()
export class GermanArchiveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly transfers: ClosingTransferService,
    @Inject(GERMAN_TSE_PROVIDER)
    private readonly tse: GermanTseProvider,
    @Inject(GERMAN_DSFINVK_PROVIDER)
    private readonly dsfinvk: GermanDsfinvkProvider,
  ) {}

  /** Both files of a period for the registers of a site; a TSS that has ended has its FINAL files. */
  async requestPeriod(
    tenantId: string,
    siteId: string,
    period: { from: string; to: string },
    userId: string,
    includeDsfinvk = true,
  ): Promise<void> {
    const registers = await this.prisma.cashRegister.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        country: LegalEntityCountry.DE,
        in_use_from: { not: null },
      },
    });
    const ended = await this.endedUnits(tenantId, siteId);
    const rows = new Map<string, Prisma.GermanRegisterArchiveCreateManyInput>();
    const base = {
      tenant_id: tenantId,
      from_day: period.from,
      to_day: period.to,
      requested_by_user_id: userId,
    };
    for (const register of registers) {
      const { legal_entity_id, provider_unit_id, secret_ref } = register;
      if (includeDsfinvk) {
        rows.set(`dsfinvk:${secret_ref}`, {
          ...base,
          legal_entity_id,
          kind: GermanArchiveKind.DSFINVK,
          scope: secret_ref!,
        });
      }
      if (ended.has(provider_unit_id!)) continue;
      rows.set(`tse:${provider_unit_id}`, {
        ...base,
        legal_entity_id,
        site_id: siteId,
        kind: GermanArchiveKind.TSE,
        scope: provider_unit_id!,
      });
    }
    const created = await this.prisma.germanRegisterArchive.createManyAndReturn(
      {
        data: [...rows.values()],
      },
    );
    for (const row of created) await this.advanceRow(row);
  }

  /** Creates the monthly rows that are due and takes every open row one step further. */
  async run(tenantId: string, now: Date): Promise<void> {
    await this.requestMonthly(tenantId, now);
    const open = await this.prisma.germanRegisterArchive.findMany({
      where: { tenant_id: tenantId, state: GermanArchiveState.REQUESTED },
      orderBy: { createdAt: 'asc' },
    });
    for (const row of open) {
      if (row.failure === 'EXPORT_FAILED' && recently(row.failed_at, now)) {
        continue;
      }
      await this.advanceRow(row);
    }
  }

  /**
   * Before a TSS ends: every closing is transferred and the DSFinV-K file is archived.
   * The TSE export itself is stored on the unit first; see `keepFinalTseExport`.
   */
  async archiveBeforeEnd(
    register: CashRegister,
    unit: GermanTseUnit,
  ): Promise<void> {
    const tenantId = register.tenant_id;
    const ofUnit = {
      register: { provider_unit_id: unit.provider_tss_id },
    };
    await this.transfers.advance(tenantId, ofUnit);
    await this.transfers.advance(tenantId, ofUnit);
    const first = await this.prisma.cashClosing.findFirst({
      where: { tenant_id: tenantId, ...ofUnit },
      orderBy: { period_end: 'asc' },
      select: { period_end: true },
    });
    if (!first) return;
    const waiting = await this.prisma.cashClosing.count({
      where: {
        tenant_id: tenantId,
        ...ofUnit,
        export_state: { not: CashClosingExportState.COMPLETED },
      },
    });
    if (waiting > 0) throw closingsNotTransferred();
    // Older months are in the monthly archives; the provider no longer has them.
    const today = germanDay(new Date());
    const since = germanDay(first.period_end);
    const oldest = providerDataFrom(today);
    const key = {
      tenant_id: tenantId,
      kind: GermanArchiveKind.DSFINVK,
      scope: register.secret_ref!,
      month: `FINAL:${unit.provider_tss_id}`,
    };
    await this.prisma.germanRegisterArchive.createMany({
      data: {
        ...key,
        legal_entity_id: register.legal_entity_id,
        from_day: since > oldest ? since : oldest,
        to_day: today,
      },
      skipDuplicates: true,
    });
    const row = await this.prisma.germanRegisterArchive.findFirstOrThrow({
      where: key,
    });
    if (row.state !== GermanArchiveState.READY) await this.advanceRow(row);
    const after = await this.prisma.germanRegisterArchive.findFirstOrThrow({
      where: key,
    });
    if (after.state !== GermanArchiveState.READY) throw tseExportPending();
  }

  /** The complete export of an ending TSS, copied into the archive. */
  async keepFinalTseExport(
    register: CashRegister,
    unit: GermanTseUnit,
  ): Promise<void> {
    await this.prisma.germanRegisterArchive.createMany({
      data: {
        tenant_id: unit.tenant_id,
        legal_entity_id: register.legal_entity_id,
        site_id: unit.site_id,
        kind: GermanArchiveKind.TSE,
        scope: unit.provider_tss_id,
        month: 'FINAL',
        provider_export_id: unit.export_id,
        state: GermanArchiveState.READY,
        content: unit.export_content,
        sha256: unit.export_sha256,
        ready_at: new Date(),
      },
      skipDuplicates: true,
    });
  }

  private async endedUnits(tenantId: string, siteId: string) {
    const units = await this.prisma.germanTseUnit.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        disabled_at: { not: null },
      },
      select: { provider_tss_id: true },
    });
    return new Set(units.map((unit) => unit.provider_tss_id));
  }

  private async requestMonthly(tenantId: string, now: Date): Promise<void> {
    const today = germanDay(now);
    const month = monthBefore(today);
    await this.requestMonthlyTse(tenantId, month, today);
    await this.requestMonthlyDsfinvk(tenantId, month);
  }

  /** The complete export of every running TSS, after the day was closed: an export can block signing. */
  private async requestMonthlyTse(
    tenantId: string,
    month: string,
    today: string,
  ): Promise<void> {
    const units = await this.prisma.germanTseUnit.findMany({
      where: {
        tenant_id: tenantId,
        initialized_at: { lt: dayStart(`${today.slice(0, 7)}-01`) },
        retiring_at: null,
        disabled_at: null,
      },
    });
    for (const unit of units) {
      const registers = {
        tenant_id: tenantId,
        provider_unit_id: unit.provider_tss_id,
      };
      const register = await this.prisma.cashRegister.findFirst({
        where: registers,
      });
      if (!register) continue;
      const dayIsOpen = await this.prisma.cashMovement.findFirst({
        where: {
          tenant_id: tenantId,
          register: registers,
          closing_id: null,
          signing_state: { in: BOOKED_STATES },
        },
        select: { id: true },
      });
      if (dayIsOpen && Number(today.slice(8)) < LAST_WAITING_DAY) continue;
      await this.prisma.germanRegisterArchive.createMany({
        data: {
          tenant_id: tenantId,
          legal_entity_id: register.legal_entity_id,
          site_id: unit.site_id,
          kind: GermanArchiveKind.TSE,
          scope: unit.provider_tss_id,
          month,
        },
        skipDuplicates: true,
      });
    }
  }

  /** One DSFinV-K file per company and month that has closings. */
  private async requestMonthlyDsfinvk(
    tenantId: string,
    month: string,
  ): Promise<void> {
    const { from, to } = monthDays(month);
    const registers = await this.prisma.cashRegister.findMany({
      where: {
        tenant_id: tenantId,
        country: LegalEntityCountry.DE,
        closings: {
          some: {
            tenant_id: tenantId,
            period_end: { gte: dayStart(from), lte: viennaDayEnd(to) },
          },
        },
      },
      select: { legal_entity_id: true, secret_ref: true },
    });
    await this.prisma.germanRegisterArchive.createMany({
      data: registers.map((register) => ({
        tenant_id: tenantId,
        legal_entity_id: register.legal_entity_id,
        kind: GermanArchiveKind.DSFINVK,
        scope: register.secret_ref!,
        month,
        from_day: from,
        to_day: to,
      })),
      skipDuplicates: true,
    });
  }

  private async advanceRow(row: GermanRegisterArchive): Promise<void> {
    let answer: Answer;
    try {
      if (row.kind === GermanArchiveKind.DSFINVK) {
        if (await this.waitsForClosings(row)) return;
      }
      const exportId = await this.exportId(row);
      answer =
        row.kind === GermanArchiveKind.TSE
          ? await this.tseStep(row, exportId)
          : await this.dsfinvkStep(row, exportId);
    } catch (error) {
      await this.update(row, {
        failure: failureOf(error),
        failed_at: new Date(),
      });
      return;
    }
    if (!answer) {
      // The provider answers again and is preparing the file: an earlier failure is over.
      if (row.failure) {
        await this.update(row, { failure: null, failed_at: null });
      }
      return;
    }
    if ('failed' in answer) {
      // A monthly archive is asked for again under a new id; a user asks again themselves.
      await this.update(row, {
        ...(row.month
          ? { provider_export_id: null }
          : { state: GermanArchiveState.FAILED }),
        failure: 'EXPORT_FAILED',
        failed_at: new Date(),
      });
      return;
    }
    await this.update(row, {
      state: GermanArchiveState.READY,
      content: new Uint8Array(answer.file),
      sha256: createHash('sha256').update(answer.file).digest('hex'),
      ready_at: new Date(),
      failure: null,
      failed_at: null,
    });
  }

  /** A DSFinV-K file is complete only with every closing of its period. */
  private async waitsForClosings(row: GermanRegisterArchive): Promise<boolean> {
    const waiting = await this.prisma.cashClosing.findFirst({
      where: {
        tenant_id: row.tenant_id,
        register: { secret_ref: row.scope },
        period_end: {
          gte: dayStart(row.from_day!),
          lte: viennaDayEnd(row.to_day!),
        },
        export_state: { not: CashClosingExportState.COMPLETED },
      },
      orderBy: { createdAt: 'asc' },
      select: { export_state: true, createdAt: true },
    });
    if (!waiting) return false;
    const late =
      waiting.export_state === CashClosingExportState.ERROR ||
      Date.now() - waiting.createdAt.getTime() > TRANSFER_GRACE_MS;
    if (late) {
      await this.update(row, {
        failure: 'CLOSINGS_NOT_TRANSFERRED',
        failed_at: new Date(),
      });
    }
    return true;
  }

  /** Stored before the call that uses it, so a lost answer is repeated with the same id. */
  private async exportId(row: GermanRegisterArchive): Promise<string> {
    if (row.provider_export_id) return row.provider_export_id;
    const id = randomUUID();
    await this.update(row, { provider_export_id: id });
    return id;
  }

  private async tseStep(
    row: GermanRegisterArchive,
    exportId: string,
  ): Promise<Answer> {
    const register = await this.prisma.cashRegister.findFirstOrThrow({
      where: { tenant_id: row.tenant_id, provider_unit_id: row.scope },
    });
    const ref = tseRef(register);
    const found = await this.fetchTseExport(ref, exportId);
    if (!found) {
      await this.tse.requestExport(ref, exportId, {
        ...(row.from_day ? { from: dayStart(row.from_day) } : {}),
        ...(row.to_day ? { to: viennaDayEnd(row.to_day) } : {}),
      });
      return null;
    }
    if (found.state === 'ERROR' || found.state === 'CANCELLED') {
      return { failed: true };
    }
    return found.file ? { file: found.file } : null;
  }

  private async fetchTseExport(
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

  private async dsfinvkStep(
    row: GermanRegisterArchive,
    exportId: string,
  ): Promise<Answer> {
    const register = await this.prisma.cashRegister.findFirstOrThrow({
      where: { tenant_id: row.tenant_id, secret_ref: row.scope },
    });
    const ref = dsfinvkRef(register);
    const found = await this.dsfinvk.fetchExport(ref, exportId);
    if (!found) {
      await this.dsfinvk.requestExport(ref, exportId, {
        from: row.from_day!,
        to: row.to_day!,
      });
      return null;
    }
    if (found.state === 'error') return { failed: true };
    return found.file ? { file: found.file } : null;
  }

  /** A READY row is frozen by the database. */
  private async update(
    row: GermanRegisterArchive,
    data: Prisma.GermanRegisterArchiveUpdateManyMutationInput,
  ): Promise<void> {
    await this.prisma.germanRegisterArchive.updateMany({
      where: {
        id: row.id,
        tenant_id: row.tenant_id,
        state: GermanArchiveState.REQUESTED,
      },
      data,
    });
  }
}

function recently(date: Date | null, now: Date): boolean {
  return !!date && now.getTime() - date.getTime() < RETRY_MS;
}
