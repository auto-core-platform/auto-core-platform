import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DEALER_INVENTORY_ROLES } from '../vehicle-stock/vehicle-stock-query.service.js';
import type {
  DemoAgentDemoIdsDto,
  DemoAgentSessionResponseDto,
} from './dto/demo-agent-session.dto.js';

const ELEVENLABS_TOKEN_URL =
  'https://api.elevenlabs.io/v1/convai/conversation/token';

type ElevenLabsTokenResponse = {
  token?: unknown;
  conversation_id?: unknown;
};

type DemoWorkshopOrder = { id: string; plate: string | null };

/**
 * Starts an ElevenLabs WebRTC session for the in-app demo agent. The API key stays on the server;
 * the browser only gets a short-lived conversation token plus ids of existing records to show.
 */
@Injectable()
export class DemoAgentService {
  private readonly logger = new Logger(DemoAgentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async createSession(): Promise<DemoAgentSessionResponseDto> {
    const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
    const agentId = process.env.ELEVENLABS_DEMO_AGENT_ID?.trim();
    if (!apiKey || !agentId) {
      throw new ServiceUnavailableException(
        'The demo agent is not configured (ELEVENLABS_API_KEY and ELEVENLABS_DEMO_AGENT_ID are required).',
      );
    }

    const tenantId = await this.tenantContext.getTenantId();
    const [token, demoIds] = await Promise.all([
      this.fetchConversationToken(apiKey, agentId),
      this.findDemoIds(tenantId),
    ]);

    return {
      conversationToken: token.conversationToken,
      conversationId: token.conversationId,
      demoIds,
    };
  }

  private async fetchConversationToken(
    apiKey: string,
    agentId: string,
  ): Promise<{ conversationToken: string; conversationId: string | null }> {
    const url = `${ELEVENLABS_TOKEN_URL}?agent_id=${encodeURIComponent(agentId)}`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: { 'xi-api-key': apiKey },
      });
    } catch (error) {
      this.logger.error(
        `ElevenLabs token request failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new BadGatewayException(
        'The demo agent session could not be started.',
      );
    }

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      this.logger.error(
        `ElevenLabs token request returned ${response.status}: ${body.slice(0, 500)}`,
      );
      throw new BadGatewayException(
        'The demo agent session could not be started.',
      );
    }

    const payload = (await response.json()) as ElevenLabsTokenResponse;
    if (typeof payload.token !== 'string' || payload.token === '') {
      this.logger.error('ElevenLabs token response has no token.');
      throw new BadGatewayException(
        'The demo agent session could not be started.',
      );
    }

    return {
      conversationToken: payload.token,
      conversationId:
        typeof payload.conversation_id === 'string'
          ? payload.conversation_id
          : null,
    };
  }

  /** Fresh demo ids, e.g. after the agent accepted a booking request during the demo. */
  async getDemoIds(): Promise<DemoAgentDemoIdsDto> {
    return this.findDemoIds(await this.tenantContext.getTenantId());
  }

  private async findDemoIds(tenantId: string): Promise<DemoAgentDemoIdsDto> {
    const [
      workshopOrder,
      invoiceId,
      purchaseOrderId,
      vehicleStockId,
      bookingSlug,
      latestBookingOrder,
    ] = await Promise.all([
      this.safeLookup('workshopOrderId', () =>
        this.findWorkshopOrder(tenantId),
      ),
      this.safeLookup('invoiceId', () => this.findInvoiceId(tenantId)),
      this.safeLookup('purchaseOrderId', () =>
        this.findPurchaseOrderId(tenantId),
      ),
      this.safeLookup('vehicleStockId', () =>
        this.findVehicleStockId(tenantId),
      ),
      this.safeLookup('bookingSlug', () => this.findBookingSlug(tenantId)),
      this.safeLookup('latestBookingOrder', () =>
        this.findLatestBookingOrder(tenantId),
      ),
    ]);
    const demoLicensePlate =
      workshopOrder?.plate ??
      (await this.safeLookup('demoLicensePlate', () =>
        this.findCustomerVehiclePlate(tenantId),
      ));
    return {
      workshopOrderId: workshopOrder?.id ?? null,
      invoiceId,
      purchaseOrderId,
      vehicleStockId,
      demoLicensePlate,
      bookingSlug,
      latestBookingOrderId: latestBookingOrder?.id ?? null,
      latestBookingOrderStatus: latestBookingOrder?.status ?? null,
      latestBookingPlate: latestBookingOrder?.plate ?? null,
      latestBookingStartAt: latestBookingOrder?.startAt ?? null,
    };
  }

  /** A missing demo record must never block the session: every lookup falls back to null. */
  private async safeLookup<T>(
    label: string,
    lookup: () => Promise<T | null>,
  ): Promise<T | null> {
    try {
      return await lookup();
    } catch (error) {
      this.logger.warn(
        `Demo lookup ${label} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  private async findWorkshopOrder(
    tenantId: string,
  ): Promise<DemoWorkshopOrder | null> {
    const select = { id: true, vehicle: { select: { plate: true } } };
    const order =
      (await this.prisma.workshopOrder.findFirst({
        where: {
          tenant_id: tenantId,
          status: { in: ['INTAKE', 'IN_PROGRESS'] },
        },
        orderBy: { createdAt: 'desc' },
        select,
      })) ??
      (await this.prisma.workshopOrder.findFirst({
        where: { tenant_id: tenantId },
        orderBy: { createdAt: 'desc' },
        select,
      }));
    if (!order) return null;
    return { id: order.id, plate: order.vehicle?.plate?.trim() || null };
  }

  private async findInvoiceId(tenantId: string): Promise<string | null> {
    const issued = await this.prisma.invoice.findFirst({
      where: { tenant_id: tenantId, status: 'ISSUED' },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (issued) return issued.id;
    const latest = await this.prisma.invoice.findFirst({
      where: { tenant_id: tenantId },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    return latest?.id ?? null;
  }

  private async findPurchaseOrderId(tenantId: string): Promise<string | null> {
    const latest = await this.prisma.purchaseOrder.findFirst({
      where: { tenant_id: tenantId },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    return latest?.id ?? null;
  }

  private async findVehicleStockId(tenantId: string): Promise<string | null> {
    const latest = await this.prisma.vehicle.findFirst({
      where: {
        tenant_id: tenantId,
        inventory_role: { in: [...DEALER_INVENTORY_ROLES] },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    return latest?.id ?? null;
  }

  private async findBookingSlug(tenantId: string): Promise<string | null> {
    const settings = await this.prisma.workshopOnlineBookingSettings.findFirst({
      where: {
        tenant_id: tenantId,
        tenant: { online_booking_enabled: true },
        site: { is_active: true },
      },
      orderBy: { createdAt: 'asc' },
      select: { public_slug: true },
    });
    return settings?.public_slug ?? null;
  }

  private async findLatestBookingOrder(tenantId: string): Promise<{
    id: string;
    status: string | null;
    plate: string | null;
    startAt: string | null;
  } | null> {
    const order = await this.prisma.workshopOrder.findFirst({
      where: { tenant_id: tenantId, online_booking_request_id: { not: null } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        status: true,
        scheduled_start_at: true,
        vehicle: { select: { plate: true } },
      },
    });
    if (!order) return null;
    return {
      id: order.id,
      status: order.status ?? null,
      plate: order.vehicle?.plate ?? null,
      startAt: order.scheduled_start_at?.toISOString() ?? null,
    };
  }

  private async findCustomerVehiclePlate(
    tenantId: string,
  ): Promise<string | null> {
    const vehicle = await this.prisma.vehicle.findFirst({
      where: {
        tenant_id: tenantId,
        inventory_role: 'CUSTOMER',
        plate: { not: null },
      },
      orderBy: { createdAt: 'desc' },
      select: { plate: true },
    });
    return vehicle?.plate?.trim() || null;
  }
}
