import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CostBearer } from '@prisma/client';
import { formatCustomerName } from '../agent-proposal/agent-proposal-order-summary.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  PayerAvailabilityDto,
  PayerProposalDto,
  WarrantyPayerOptionsDto,
} from './dto/warranty-payer-options.dto.js';
import { effectiveLineCostBearer } from './invoice-split.helpers.js';
import {
  approvedLineIds,
  loadPayerBook,
  paidFromSettings,
  PAID_BY_THIRD_PARTY,
} from './payer/third-party-payer.js';

const POSSIBLE_PAYER_LIMIT = 50;

const NAME_SELECT = {
  id: true,
  type: true,
  company_name: true,
  first_name: true,
  last_name: true,
} as const;

type NamedRow = { id: string } & Parameters<typeof formatCustomerName>[0];

const nameOf = (row: NamedRow) => formatCustomerName(row) ?? row.id;

type OptionsTask = {
  id: string;
  cost_bearer: CostBearer;
  from_recall: boolean;
  line_items: Array<{ id: string; cost_bearer: CostBearer | null }>;
};

/** The warranty and goodwill work of a task: by its lines, without any by the task itself. */
function paidWorkOf(task: OptionsTask, approved: Set<string>) {
  const lines = task.line_items.length > 0 ? task.line_items : [null];
  return lines
    .map((line) => ({
      bearer: effectiveLineCostBearer(task, line ?? {}),
      fromSettings: paidFromSettings(task, line ?? {}, approved),
    }))
    .filter((work) => PAID_BY_THIRD_PARTY.includes(work.bearer));
}

function proposalOf(
  book: Awaited<ReturnType<typeof loadPayerBook>>,
  bearer: CostBearer,
  fromSettings: boolean,
) {
  try {
    return book.propose(bearer, fromSettings);
  } catch (error) {
    if (error instanceof ConflictException) return null;
    throw error;
  }
}

/** One entry per task and distinct proposal. */
function taskProposals(
  book: Awaited<ReturnType<typeof loadPayerBook>>,
  tasks: OptionsTask[],
  approved: Set<string>,
) {
  return tasks.flatMap((task) => {
    const distinct = new Map(
      paidWorkOf(task, approved).map(({ bearer, fromSettings }) => {
        const proposal = proposalOf(book, bearer, fromSettings);
        const entry = { taskId: task.id, bearer, proposal };
        return [`${bearer}|${proposal?.payerCustomerId ?? ''}`, entry];
      }),
    );
    return [...distinct.values()];
  });
}

/** AUT-4587: who warranty and goodwill work of an order would be billed to, shown at the selection. */
@Injectable()
export class WarrantyPayerOptionsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
  ) {}

  /**
   * AUT-3911: whether a warranty or goodwill payer is on file, asked at intake before an order exists.
   * A new car has no make on file yet, so any payer row of the bearer then counts.
   */
  async getAvailability(
    bearer: CostBearer,
    vehicleId?: string,
  ): Promise<PayerAvailabilityDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    return this.prisma.$transaction(async (tx) => {
      if (!vehicleId) {
        const row = await tx.costBearerPayer.findFirst({
          where: { tenant_id: tenantId, cost_bearer: bearer },
          select: { id: true },
        });
        return { status: row ? 'OK' : 'MISSING' };
      }
      const vehicle = await tx.vehicle.findFirst({
        where: { id: vehicleId, tenant_id: tenantId },
        select: { make_brand_id: true },
      });
      if (!vehicle) throw new NotFoundException('Vehicle not found');
      const book = await loadPayerBook(tx, {
        tenantId,
        siteId,
        vehicleId,
        brandId: vehicle.make_brand_id,
      });
      try {
        book.propose(bearer);
        return { status: 'OK' };
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
        const code = (error.getResponse() as { code?: string }).code;
        return {
          status:
            code === 'COST_BEARER_PAYER_AMBIGUOUS' ? 'AMBIGUOUS' : 'MISSING',
        };
      }
    });
  }

  async getOptions(orderId: string): Promise<WarrantyPayerOptionsDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.workshopOrder.findFirst({
        where: {
          id: orderId,
          tenant_id: tenantId,
          site_id: { in: authorizedSiteIds },
        },
        select: {
          site_id: true,
          vehicle_id: true,
          vehicle: { select: { make_brand_id: true } },
          tasks: {
            select: {
              id: true,
              payer_customer_id: true,
              cost_bearer: true,
              from_recall: true,
              line_items: { select: { id: true, cost_bearer: true } },
            },
          },
        },
      });
      if (!order?.site_id) {
        throw new NotFoundException(`Workshop order ${orderId} not found`);
      }
      const book = await loadPayerBook(tx, {
        tenantId,
        siteId: order.site_id,
        vehicleId: order.vehicle_id,
        brandId: order.vehicle?.make_brand_id ?? null,
      });
      const approved = await approvedLineIds(
        tx,
        tenantId,
        orderId,
        order.tasks,
      );
      const proposed = taskProposals(book, order.tasks, approved);
      const wanted = [
        ...proposed.flatMap((p) => p.proposal?.payerCustomerId ?? []),
        ...order.tasks.flatMap((task) => task.payer_customer_id ?? []),
      ];
      const [named, marked] = await Promise.all([
        tx.customer.findMany({
          where: { tenant_id: tenantId, id: { in: wanted } },
          select: NAME_SELECT,
        }),
        tx.customer.findMany({
          where: { tenant_id: tenantId, is_warranty_payer: true },
          select: NAME_SELECT,
          orderBy: [{ company_name: 'asc' }, { last_name: 'asc' }],
          take: POSSIBLE_PAYER_LIMIT,
        }),
      ]);
      const names = new Map(named.map((row) => [row.id, nameOf(row)]));
      return {
        task_proposals: proposed.map(
          ({ taskId, bearer, proposal }): PayerProposalDto => ({
            task_id: taskId,
            cost_bearer: bearer,
            payer_customer_id: proposal?.payerCustomerId ?? null,
            payer_name: proposal
              ? (names.get(proposal.payerCustomerId) ?? null)
              : null,
            source: proposal?.source ?? null,
          }),
        ),
        task_payers: order.tasks.flatMap((task) =>
          task.payer_customer_id
            ? {
                task_id: task.id,
                payer_customer_id: task.payer_customer_id,
                payer_name:
                  names.get(task.payer_customer_id) ?? task.payer_customer_id,
              }
            : [],
        ),
        possible_payers: marked.map((row) => ({
          id: row.id,
          name: nameOf(row),
        })),
      };
    });
  }
}
