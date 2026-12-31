import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CashClosingExportState,
  GermanArchiveKind,
  GermanArchiveState,
  LegalEntityCountry,
  type Prisma,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { SiteContextService } from '../../../site/site-context.service.js';
import {
  AUSTRIAN_SETUP_ERROR_CODES,
  conflictStep,
} from '../../austria/austrian-setup.errors.js';
import { CashActorService } from '../../cash-actor.service.js';
import { CashRegisterSiteService } from '../../cash-register-site.service.js';
import { ClosingTransferService } from './closing-transfer.service.js';
import { germanDay, providerDataFrom } from './german-archive.periods.js';
import { GermanArchiveService } from './german-archive.service.js';
import type {
  GermanExportOverviewDto,
  GermanExportPeriodDto,
} from './german-export.dto.js';

/** Files per page. */
const PAGE_SIZE = 20;

const FILE = {
  id: true,
  kind: true,
  month: true,
  from_day: true,
  to_day: true,
  state: true,
  failure: true,
  sha256: true,
  createdAt: true,
} satisfies Prisma.GermanRegisterArchiveSelect;

type ListedFile = Prisma.GermanRegisterArchiveGetPayload<{
  select: typeof FILE;
}>;

function view(file: ListedFile) {
  return {
    id: file.id,
    kind: file.kind,
    month: file.month?.startsWith('FINAL') ? 'FINAL' : file.month,
    from: file.from_day,
    to: file.to_day,
    state: file.state,
    failure: file.failure,
    checksum: file.sha256,
    createdAt: file.createdAt.toISOString(),
  };
}

/** AUT-4495: what an owner, admin or accountant sees and starts for one German site. */
@Injectable()
export class GermanExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sites: CashRegisterSiteService,
    private readonly actors: CashActorService,
    private readonly transfers: ClosingTransferService,
    private readonly archives: GermanArchiveService,
    private readonly siteContext: SiteContextService,
  ) {}

  /** `cursor` is the last file of the page before. */
  async overview(
    siteId: string,
    cursor?: string,
  ): Promise<GermanExportOverviewDto> {
    const { tenantId, site } = await this.sites.loadSite(siteId);
    const includeDsfinvk = await this.coversLegalEntity(
      tenantId,
      site.legal_entity_id,
    );
    const where = this.filesOf(
      tenantId,
      siteId,
      site.legal_entity_id,
      includeDsfinvk,
    );
    const after = cursor
      ? await this.prisma.germanRegisterArchive.findFirst({
          where: { ...where, id: cursor },
          select: { id: true },
        })
      : null;
    const [closings, rows, failed] = await Promise.all([
      this.prisma.cashClosing.findMany({
        where: {
          tenant_id: tenantId,
          site_id: siteId,
          export_state: { not: CashClosingExportState.COMPLETED },
          register: { country: LegalEntityCountry.DE },
        },
        orderBy: { period_end: 'asc' },
        include: { register: { select: { name: true } } },
      }),
      this.prisma.germanRegisterArchive.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { kind: 'asc' }, { id: 'asc' }],
        ...(after ? { cursor: { id: after.id }, skip: 1 } : {}),
        take: PAGE_SIZE + 1,
        select: FILE,
      }),
      // Not paged: a failed archive stays visible until it is there.
      this.prisma.germanRegisterArchive.findMany({
        where: {
          ...where,
          month: { not: null },
          state: { not: GermanArchiveState.READY },
          failure: { not: null },
        },
        orderBy: [{ createdAt: 'asc' }, { kind: 'asc' }],
        select: FILE,
      }),
    ]);
    const page = rows.slice(0, PAGE_SIZE);
    return {
      closings: closings.map((closing) => ({
        closingId: closing.id,
        registerName: closing.register.name,
        number: closing.number,
        businessDay: germanDay(closing.period_end),
        state: closing.export_state as 'PENDING' | 'SENT' | 'ERROR',
        error: closing.export_error,
      })),
      files: page.map(view),
      nextCursor: rows.length > PAGE_SIZE ? page[page.length - 1].id : null,
      failedFiles: failed.map(view),
    };
  }

  async create(
    siteId: string,
    period: GermanExportPeriodDto,
  ): Promise<GermanExportOverviewDto> {
    if (period.from > period.to) {
      throw new BadRequestException('The period ends before it starts.');
    }
    if (period.from < providerDataFrom(germanDay(new Date()))) {
      throw new BadRequestException(
        'The provider keeps three months only; older data is in the monthly files.',
      );
    }
    const { tenantId, site } = await this.sites.loadSite(siteId);
    const userId = await this.actors.currentUserId(tenantId);
    const includeDsfinvk = await this.coversLegalEntity(
      tenantId,
      site.legal_entity_id,
    );
    await this.archives.requestPeriod(
      tenantId,
      siteId,
      period,
      userId,
      includeDsfinvk,
    );
    return this.overview(siteId);
  }

  async download(
    siteId: string,
    archiveId: string,
  ): Promise<{ filename: string; content: Buffer }> {
    const { tenantId, site } = await this.sites.loadSite(siteId);
    const includeDsfinvk = await this.coversLegalEntity(
      tenantId,
      site.legal_entity_id,
    );
    const file = await this.prisma.germanRegisterArchive.findFirst({
      where: {
        ...this.filesOf(tenantId, siteId, site.legal_entity_id, includeDsfinvk),
        id: archiveId,
        state: GermanArchiveState.READY,
      },
    });
    if (!file?.content) throw new NotFoundException('File not found');
    const content = Buffer.from(file.content);
    const name = file.kind === GermanArchiveKind.TSE ? 'tse' : 'dsfinvk';
    const period = file.from_day
      ? `${file.from_day}-${file.to_day}`
      : (file.month ?? germanDay(file.createdAt)).toLowerCase();
    // The provider delivers TAR or ZIP; a ZIP starts with "PK".
    const type = content.subarray(0, 2).toString() === 'PK' ? 'zip' : 'tar';
    return { filename: `${name}-${period}.${type}`, content };
  }

  async resend(
    siteId: string,
    closingId: string,
  ): Promise<GermanExportOverviewDto> {
    const { tenantId } = await this.sites.loadSite(siteId);
    const closing = await this.prisma.cashClosing.findFirst({
      where: { id: closingId, tenant_id: tenantId, site_id: siteId },
      select: { id: true },
    });
    if (!closing) throw new NotFoundException('Closing not found');
    if (!(await this.transfers.resend(tenantId, closingId))) {
      throw conflictStep(
        AUSTRIAN_SETUP_ERROR_CODES.STATE_CONFLICT,
        'This closing was not refused.',
      );
    }
    return this.overview(siteId);
  }

  /** Company-wide DSFinV-K archives require active membership on every active site of the company (S25). */
  private async coversLegalEntity(
    tenantId: string,
    legalEntityId: string,
  ): Promise<boolean> {
    const [authorizedSiteIds, activeSites] = await Promise.all([
      this.siteContext.listAuthorizedSiteIds(),
      this.prisma.site.findMany({
        where: {
          tenant_id: tenantId,
          legal_entity_id: legalEntityId,
          is_active: true,
        },
        select: { id: true },
      }),
    ]);
    if (activeSites.length === 0) return false;
    const authorized = new Set(authorizedSiteIds);
    return activeSites.every((site) => authorized.has(site.id));
  }

  /** The TSS of the site, and the DSFinV-K files of its company only when the caller covers all active sites. */
  private filesOf(
    tenantId: string,
    siteId: string,
    legalEntityId: string,
    includeDsfinvk: boolean,
  ) {
    if (!includeDsfinvk) {
      return {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        site_id: siteId,
      } satisfies Prisma.GermanRegisterArchiveWhereInput;
    }
    return {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      OR: [{ site_id: siteId }, { kind: GermanArchiveKind.DSFINVK }],
    } satisfies Prisma.GermanRegisterArchiveWhereInput;
  }
}
