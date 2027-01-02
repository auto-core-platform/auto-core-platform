import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  RequestMethod,
  ValidationPipe,
} from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
const SWAGGER_API_RESPONSE = 'swagger/apiResponse';
import { parsePaginationParams } from './workshop-controller.http-helpers.js';
import { WorkshopController } from './workshop.controller.js';
import { WorkshopOrderPdfController } from './workshop-order-pdf.controller.js';
import { WorkshopOrderTasksController } from './workshop-order-tasks.controller.js';
import { WorkshopPartLineActionsService } from './workshop-part-line-actions.service.js';
import { WorkshopPartRequestsService } from './workshop-part-requests.service.js';
import { WorkshopOrdersController } from './workshop-orders.controller.js';
import { WorkshopSiteCopyService } from './workshop-site-copy.service.js';
import { WorkshopHolidayController } from './workshop-holidays.controller.js';
import { WorkshopSettingsController } from './workshop-settings.controller.js';
import { WorkshopPlannerController } from './workshop-planner.controller.js';
import { WorkshopBoardReassignService } from './workshop-board-reassign.service.js';
import { WorkshopBoardService } from './workshop-board.service.js';
import { WorkshopCatalogLineService } from './workshop-catalog-line.service.js';
import { WorkshopCalendarImpactService } from './workshop-calendar-impact.service.js';
import { WorkshopHolidayService } from './workshop-holiday.service.js';
import { WorkshopIntakeService } from './workshop-intake.service.js';
import { WorkshopInvoiceService } from './workshop-invoice.service.js';
import { WorkshopOrderListService } from './workshop-order-list.service.js';
import { WorkshopPdfService } from './workshop-pdf.service.js';
import { WorkshopLaborEntryService } from './workshop-labor-entry.service.js';
import { WorkshopCoreLineService } from './workshop-core-line.service.js';
import { WorkshopNoticeTaskService } from './workshop-notice-task.service.js';
import { WorkshopPickPartsService } from './workshop-pick-parts.service.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { WorkshopPlannerService } from './workshop-planner.service.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';
import { WorkshopTaskService } from './workshop-task.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { FindAllWorkshopOrdersQueryDto } from './dto/find-all-workshop-orders-query.dto.js';
import { PickWorkshopPartsResponseDto } from './dto/pick-workshop-parts-response.dto.js';
import { AddWorkshopTaskLineFromCatalogResponseDto } from './dto/workshop-catalog-line-response.dto.js';
import { WorkshopInspectionService } from './workshop-inspection.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { EffectiveCapabilitiesService } from '../common/country-pack/effective-capabilities.guard.js';
import { LaborCostRateWriteGuard } from '../labor/labor-cost-rate-write.guard.js';
import { TaskMechanicWriteGuard } from './workshop-task-mechanic-write.guard.js';

describe('WorkshopOrdersController', () => {
  let controller: WorkshopOrdersController;

  const mockIntakeService = {
    findAll: vi.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [WorkshopOrdersController],
      providers: [
        { provide: WorkshopIntakeService, useValue: mockIntakeService },
        { provide: WorkshopInvoiceService, useValue: {} },
        { provide: EffectiveCapabilitiesService, useValue: {} },
        { provide: WorkshopOrderListService, useValue: {} },
        { provide: PermissionResolver, useValue: {} },
        { provide: PrismaService, useValue: {} },
      ],
    }).compile();

    controller = module.get(WorkshopOrdersController);
    vi.clearAllMocks();
  });

  it('delegates findAll to intake service with parsed pagination', () => {
    mockIntakeService.findAll.mockReturnValue({ data: [], meta: {} });
    const query = {
      search: 'oil',
      page: '2',
      pageSize: '25',
      sortField: 'createdAt',
      sortDirection: 'desc' as const,
    };
    const result = controller.findAll(query);

    expect(mockIntakeService.findAll).toHaveBeenCalledWith({
      search: 'oil',
      page: 2,
      pageSize: 25,
      sortField: 'createdAt',
      sortDirection: 'desc',
    });
    expect(result).toEqual({ data: [], meta: {} });
  });

  it('validates FindAllWorkshopOrdersQueryDto with ValidationPipe', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    const validQuery = {
      search: 'brake',
      page: '1',
      pageSize: '20',
      sortField: 'order_number',
      sortDirection: 'desc',
    };

    const transformed = await pipe.transform(validQuery, {
      type: 'query',
      metatype: FindAllWorkshopOrdersQueryDto,
    });

    expect(transformed).toEqual(validQuery);

    await expect(
      pipe.transform(
        { ...validQuery, unknownField: 'not-allowed' },
        {
          type: 'query',
          metatype: FindAllWorkshopOrdersQueryDto,
        },
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      pipe.transform(
        { ...validQuery, sortDirection: 'invalid-dir' },
        {
          type: 'query',
          metatype: FindAllWorkshopOrdersQueryDto,
        },
      ),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('WorkshopOrderPdfController', () => {
  let controller: WorkshopOrderPdfController;
  const mockPdfService = {
    requestGeneration: vi.fn(),
  };
  const originalTargetBaseUrl = process.env.CLOUD_TASKS_TARGET_BASE_URL;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [WorkshopOrderPdfController],
      providers: [
        { provide: PermissionResolver, useValue: {} },
        { provide: WorkshopPdfService, useValue: mockPdfService },
        {
          provide: TenantContextService,
          useValue: { setTenantIdForWorker: vi.fn() },
        },
        {
          provide: PermissionResolver,
          useValue: { resolveUser: vi.fn().mockResolvedValue(null) },
        },
      ],
    }).compile();

    controller = module.get(WorkshopOrderPdfController);
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (originalTargetBaseUrl === undefined) {
      delete process.env.CLOUD_TASKS_TARGET_BASE_URL;
    } else {
      process.env.CLOUD_TASKS_TARGET_BASE_URL = originalTargetBaseUrl;
    }
  });

  it('uses the configured Cloud Tasks base URL for workshop PDF generation', async () => {
    process.env.CLOUD_TASKS_TARGET_BASE_URL = 'https://app.example.com/api';
    mockPdfService.requestGeneration.mockResolvedValue({
      mode: 'enqueued',
      taskId: 'task-1',
    });

    await expect(
      controller.generatePdf('11111111-1111-1111-1111-111111111111'),
    ).resolves.toEqual({
      message: 'PDF generation enqueued',
      enqueued: true,
      taskId: 'task-1',
    });

    expect(mockPdfService.requestGeneration).toHaveBeenCalledWith(
      '11111111-1111-1111-1111-111111111111',
      { targetBaseUrl: 'https://app.example.com/api' },
    );
  });
});

describe('WorkshopOrderTasksController', () => {
  let controller: WorkshopOrderTasksController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [WorkshopOrderTasksController],
      providers: [
        { provide: WorkshopCatalogLineService, useValue: {} },
        { provide: WorkshopInspectionService, useValue: {} },
        { provide: WorkshopPickPartsService, useValue: {} },
        { provide: WorkshopTaskService, useValue: {} },
        { provide: WorkshopNoticeTaskService, useValue: {} },
        { provide: WorkshopLaborEntryService, useValue: {} },
        { provide: WorkshopPartRequestsService, useValue: {} },
        { provide: WorkshopPartLineActionsService, useValue: {} },
        { provide: WorkshopCoreLineService, useValue: {} },
        { provide: EffectiveCapabilitiesService, useValue: {} },
        { provide: TenantContextService, useValue: {} },
        { provide: PermissionResolver, useValue: {} },
      ],
    })
      .overrideGuard(PermissionGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(TaskMechanicWriteGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(LaborCostRateWriteGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(WorkshopOrderTasksController);
  });

  it('registers pick-parts route under workshop orders path', () => {
    const routePath = Reflect.getMetadata(PATH_METADATA, controller.pickParts);
    const routeMethod = Reflect.getMetadata(
      METHOD_METADATA,
      controller.pickParts,
    );

    expect(routePath).toBe('orders/:id/pick-parts');
    expect(routeMethod).toBe(RequestMethod.POST);
  });

  it('documents pick-parts response schema in Swagger metadata', () => {
    const responses = Reflect.getMetadata(
      SWAGGER_API_RESPONSE,
      controller.pickParts,
    ) as Record<string, { type?: unknown }>;

    expect(responses?.['201']?.type).toBe(PickWorkshopPartsResponseDto);
  });

  it('registers the token-only catalog line route with a 200 response', () => {
    const routePath = Reflect.getMetadata(
      PATH_METADATA,
      controller.addTaskLineFromCatalog,
    );
    const routeMethod = Reflect.getMetadata(
      METHOD_METADATA,
      controller.addTaskLineFromCatalog,
    );
    const responses = Reflect.getMetadata(
      SWAGGER_API_RESPONSE,
      controller.addTaskLineFromCatalog,
    ) as Record<string, { type?: unknown }>;

    expect(routePath).toBe('orders/:id/tasks/:taskId/lines/from-catalog');
    expect(routeMethod).toBe(RequestMethod.POST);
    expect(responses?.['200']?.type).toBe(
      AddWorkshopTaskLineFromCatalogResponseDto,
    );
    expect(responses?.['401']).toBeDefined();
    expect(responses?.['409']).toBeDefined();
  });
});

describe('WorkshopController', () => {
  let controller: WorkshopController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkshopController,
        { provide: WorkshopIntakeService, useValue: {} },
        { provide: WorkshopBoardService, useValue: {} },
        { provide: WorkshopBoardReassignService, useValue: {} },
        { provide: PermissionResolver, useValue: {} },
      ],
    }).compile();

    controller = module.get(WorkshopController);
  });

  it('exposes workshop search on the workshop controller', () => {
    const routePath = Reflect.getMetadata(PATH_METADATA, controller.search);
    expect(routePath).toBe('search');
  });
});

describe('workshop pagination helpers', () => {
  describe('parsePaginationParams', () => {
    it('parses valid positive integer page and pageSize', () => {
      expect(parsePaginationParams('1', '20')).toEqual({
        page: 1,
        pageSize: 20,
      });
      expect(parsePaginationParams(undefined, undefined)).toEqual({
        page: undefined,
        pageSize: undefined,
      });
    });

    it('throws BadRequestException for invalid page or pageSize', () => {
      expect(() => parsePaginationParams('0', '10')).toThrow(
        BadRequestException,
      );
      expect(() => parsePaginationParams('-1', '10')).toThrow(
        BadRequestException,
      );
      expect(() => parsePaginationParams('abc', '10')).toThrow(
        BadRequestException,
      );
      expect(() => parsePaginationParams('1', '0')).toThrow(
        BadRequestException,
      );
      expect(() => parsePaginationParams('1', 'xyz')).toThrow(
        BadRequestException,
      );
    });
  });
});

describe('WorkshopHolidayController', () => {
  let controller: WorkshopHolidayController;
  const mockHolidayService = {
    listHolidays: vi.fn(),
    createHoliday: vi.fn(),
    importPublicHolidays: vi.fn(),
    updateHoliday: vi.fn(),
    deleteHoliday: vi.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [WorkshopHolidayController],
      providers: [
        { provide: WorkshopHolidayService, useValue: mockHolidayService },
        { provide: WorkshopCalendarImpactService, useValue: {} },
        { provide: WorkshopSiteCopyService, useValue: {} },
      ],
    })
      .overrideGuard(PermissionGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(TaskMechanicWriteGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(WorkshopHolidayController);
    vi.clearAllMocks();
  });

  it('delegates listHolidays, create, import, update, and delete', async () => {
    mockHolidayService.listHolidays.mockResolvedValue([]);
    await controller.listHolidays({ from: '2026-01-01', to: '2026-12-31' });
    expect(mockHolidayService.listHolidays).toHaveBeenCalledWith(
      '2026-01-01',
      '2026-12-31',
    );

    mockHolidayService.createHoliday.mockResolvedValue({ id: 'h-1' });
    await controller.createHoliday({
      name: 'New Year',
      date: '2026-01-01',
    } as any);
    expect(mockHolidayService.createHoliday).toHaveBeenCalled();

    mockHolidayService.importPublicHolidays.mockResolvedValue({ imported: 1 });
    await controller.importHolidays({ countryCode: 'DE', year: 2026 } as any);
    expect(mockHolidayService.importPublicHolidays).toHaveBeenCalled();

    mockHolidayService.updateHoliday.mockResolvedValue({ id: 'h-1' });
    await controller.updateHoliday('11111111-1111-1111-1111-111111111111', {
      name: 'Updated',
    });
    expect(mockHolidayService.updateHoliday).toHaveBeenCalledWith(
      '11111111-1111-1111-1111-111111111111',
      { name: 'Updated' },
    );

    mockHolidayService.deleteHoliday.mockResolvedValue(undefined);
    await controller.deleteHoliday('11111111-1111-1111-1111-111111111111');
    expect(mockHolidayService.deleteHoliday).toHaveBeenCalledWith(
      '11111111-1111-1111-1111-111111111111',
    );
  });
});

describe('WorkshopSettingsController', () => {
  let controller: WorkshopSettingsController;
  const mockSettingsService = {
    getSettings: vi.fn(),
    updateSettings: vi.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [WorkshopSettingsController],
      providers: [
        { provide: WorkshopSettingsService, useValue: mockSettingsService },
        { provide: WorkshopSiteCopyService, useValue: {} },
      ],
    })
      .overrideGuard(PermissionGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(TaskMechanicWriteGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(WorkshopSettingsController);
    vi.clearAllMocks();
  });

  it('delegates getSettings and updateSettings', async () => {
    mockSettingsService.getSettings.mockResolvedValue({ id: 's-1' });
    await controller.getSettings();
    expect(mockSettingsService.getSettings).toHaveBeenCalled();

    mockSettingsService.updateSettings.mockResolvedValue({ id: 's-1' });
    await controller.updateSettings({} as any);
    expect(mockSettingsService.updateSettings).toHaveBeenCalled();
  });
});

describe('WorkshopPlannerController', () => {
  let controller: WorkshopPlannerController;
  const mockPlannerService = {
    getPlanner: vi.fn(),
    findNextSlots: vi.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [WorkshopPlannerController],
      providers: [
        { provide: WorkshopPlannerService, useValue: mockPlannerService },
      ],
    })
      .overrideGuard(PermissionGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(TaskMechanicWriteGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(WorkshopPlannerController);
    vi.clearAllMocks();
  });

  it('delegates getPlanner', async () => {
    mockPlannerService.getPlanner.mockResolvedValue({ grid: [] });
    await controller.getPlanner({} as any);
    expect(mockPlannerService.getPlanner).toHaveBeenCalled();
  });

  it('delegates listNextSlots', async () => {
    mockPlannerService.findNextSlots.mockResolvedValue({ slots: [] });
    await controller.listNextSlots({ durationMinutes: 180 });
    expect(mockPlannerService.findNextSlots).toHaveBeenCalledWith({
      durationMinutes: 180,
    });
  });
});
