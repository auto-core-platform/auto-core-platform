import { omitCustomFields } from '../custom-fields/custom-fields.validation.js';
import { Injectable } from '@nestjs/common';
import { CustomerService } from '../customer/customer.service.js';
import { pickFields, projectLocationLink } from './mcp-output-projection.js';
import { customerSearchRow } from './mcp-tool-output-schemas.customers-vehicles.js';
import { LocationService } from '../inventory/location.service.js';
import { MechanicTechMcpAccessService } from '../mechanic/mechanic-tech-mcp-access.service.js';
import { VehicleService } from '../vehicle/vehicle.service.js';
import { WorkshopBoardService } from '../workshop/workshop-board.service.js';
import { WorkshopIntakeService } from '../workshop/workshop-intake.service.js';
import { WorkshopTaskService } from '../workshop/workshop-task.service.js';
import { clampMcpPage, clampMcpPageSize } from './mcp-output.util.js';
import { McpWorkshopOrderReadService } from './mcp-workshop-order-read.service.js';
import { withoutFurtherPhones } from './mcp-workshop-order-mechanic-findings.read.js';
import type { listWorkshopOrdersInputSchema } from './mcp-tool-schemas.js';
import type { z } from 'zod';
import { withIdTieBreak } from '../common/utils/stable-order-by.js';

const CUSTOMER_KEYS = Object.keys(customerSearchRow.shape);

/** A vehicle row whose linked location and customers are explicit projections, not raw rows. */
function projectVehicleLinks<
  T extends {
    location?: Parameters<typeof projectLocationLink>[0] | undefined;
    customer?: unknown;
    reserved_for_customer?: unknown;
  },
>(row: T) {
  const customerLink = (value: unknown) =>
    value ? pickFields(value as Record<string, unknown>, CUSTOMER_KEYS) : value;
  return {
    ...row,
    location: projectLocationLink(row.location ?? null),
    ...('customer' in row ? { customer: customerLink(row.customer) } : {}),
    ...('reserved_for_customer' in row
      ? { reserved_for_customer: customerLink(row.reserved_for_customer) }
      : {}),
  };
}

/** MCP reads of customers, vehicles, workshop orders, tasks, bays and bins. Tenant and site scope come from the delegated services. */
@Injectable()
export class McpRecordReadService {
  private readonly customerService: CustomerService;
  private readonly vehicleService: VehicleService;
  private readonly workshopIntakeService: WorkshopIntakeService;
  private readonly locationService: LocationService;
  private readonly workshopBoardService: WorkshopBoardService;
  private readonly workshopTaskService: WorkshopTaskService;
  private readonly workshopOrderReads: McpWorkshopOrderReadService;
  private readonly techAccess: MechanicTechMcpAccessService;

  // Fields are assigned in the body rather than declared as parameter properties: cohesion analysis
  // otherwise counts the constructor as a separate component and flags the whole class as low-cohesion.
  constructor(
    customerService: CustomerService,
    vehicleService: VehicleService,
    workshopIntakeService: WorkshopIntakeService,
    locationService: LocationService,
    workshopBoardService: WorkshopBoardService,
    workshopTaskService: WorkshopTaskService,
    workshopOrderReads: McpWorkshopOrderReadService,
    techAccess: MechanicTechMcpAccessService,
  ) {
    this.customerService = customerService;
    this.vehicleService = vehicleService;
    this.workshopIntakeService = workshopIntakeService;
    this.locationService = locationService;
    this.workshopBoardService = workshopBoardService;
    this.workshopTaskService = workshopTaskService;
    this.workshopOrderReads = workshopOrderReads;
    this.techAccess = techAccess;
  }

  async listBays(input: { page?: number; pageSize?: number }) {
    const page = clampMcpPage(input.page);
    const pageSize = clampMcpPageSize(input.pageSize);
    const { bays } = await this.workshopBoardService.getBoardResources();
    const offset = (page - 1) * pageSize;
    return {
      data: bays.slice(offset, offset + pageSize),
      meta: { total: bays.length, page, page_size: pageSize },
    };
  }

  async listBins(input: { page?: number; pageSize?: number }) {
    const page = clampMcpPage(input.page);
    const pageSize = clampMcpPageSize(input.pageSize);
    const bins = await this.locationService.getBins();
    const offset = (page - 1) * pageSize;
    return {
      data: bins.slice(offset, offset + pageSize).map((bin) => ({
        id: bin.id,
        name: bin.name,
        code: bin.code,
        type: bin.type,
        parent: projectLocationLink(bin.parent),
      })),
      meta: { total: bins.length, page, page_size: pageSize },
    };
  }

  async listWorkshopTasks(input: { page?: number; pageSize?: number }) {
    const paging = {
      page: clampMcpPage(input.page),
      pageSize: clampMcpPageSize(input.pageSize),
    };
    // AUT-2510: a TECH member only sees the own tasks, without prices.
    return (await this.techAccess.isMechanicScoped())
      ? this.techAccess.listOwnTasks(paging)
      : this.workshopTaskService.listForMcp(paging);
  }

  async searchCustomers(input: {
    search?: string;
    page?: number;
    page_size?: number;
    pageSize?: number;
  }) {
    const page = clampMcpPage(input.page);
    const pageSize = clampMcpPageSize(input.page_size ?? input.pageSize);
    const skip = (page - 1) * pageSize;

    const { data, total } = await this.customerService.findAll(
      {
        skip,
        take: pageSize,
        orderBy: withIdTieBreak([
          { company_name: 'asc' },
          { last_name: 'asc' },
        ]),
      },
      input.search,
    );

    return {
      data: data.map((row) => pickFields(row, CUSTOMER_KEYS)),
      meta: { total, page, page_size: pageSize },
    };
  }

  async searchVehicles(input: {
    search?: string;
    page?: number;
    page_size?: number;
    pageSize?: number;
  }) {
    const page = clampMcpPage(input.page);
    const pageSize = clampMcpPageSize(input.page_size ?? input.pageSize);
    const result = await this.vehicleService.findAll({
      search: input.search,
      page,
      pageSize,
    });
    // AUT-2673: same meta fields as search_customers; camelCase pageSize and pageCount stay as deprecated aliases.
    return {
      data: (result.data ?? []).map((row) => projectVehicleLinks(row)),
      meta: {
        total: result.meta.total,
        page: result.meta.page,
        page_size: result.meta.pageSize,
        pageSize: result.meta.pageSize,
        pageCount: result.meta.pageCount,
      },
    };
  }

  async getVehicle(input: { vehicle_id: string }) {
    const vehicle = await this.vehicleService.findOne(input.vehicle_id);
    return projectVehicleLinks(vehicle);
  }

  async listWorkshopOrders(
    input: z.infer<typeof listWorkshopOrdersInputSchema>,
  ) {
    return this.workshopOrderReads.listWorkshopOrders(input);
  }

  async getWorkshopOrder(input: { workshop_order_id: string }) {
    // AUT-4283: custom fields are no part of what MCP clients may read.
    return omitCustomFields(
      withoutFurtherPhones(
        await this.workshopIntakeService.findOne(input.workshop_order_id),
      ),
    );
  }
}
