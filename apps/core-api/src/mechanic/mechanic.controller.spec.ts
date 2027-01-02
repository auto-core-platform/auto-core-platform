import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import {
  LaborPauseReason,
  WorkshopMediaUrlStrategy,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { MechanicQueueResponseDto } from './dto/mechanic-queue-item.dto.js';
import type { MechanicTaskDetailDto } from './dto/mechanic-task-detail.dto.js';
import type { SaveDiagnosticsResponseDto } from './dto/save-diagnostics.dto.js';
import type { RequestPartResponseDto } from './dto/request-part.dto.js';
import type {
  MediaUploadPolicyDto,
  WorkshopMediaDto,
} from './dto/media.dto.js';
import { MechanicController } from './mechanic.controller.js';
import { MechanicExecutionService } from './mechanic-execution.service.js';
import { MechanicIdentityService } from './mechanic-identity.service.js';
import { MechanicMediaService } from './mechanic-media.service.js';
import { MechanicVoiceNoteService } from './mechanic-voice-note.service.js';
import { WorkshopInspectionService } from '../workshop/workshop-inspection.service.js';
import { MechanicPartSuggestionService } from './mechanic-part-suggestion.service.js';
import { MechanicCheckInService } from './mechanic-check-in.service.js';
import { MechanicVehicleFileService } from './mechanic-vehicle-file.service.js';
import { MechanicFindingService } from './mechanic-finding.service.js';
import { MechanicPartHandoverService } from './mechanic-part-handover.service.js';

const MECHANIC_ID = '11111111-1111-1111-1111-111111111111';
const TASK_ID = '22222222-2222-2222-2222-222222222222';

describe('MechanicController', () => {
  let controller: MechanicController;

  const mockMechanicService = {
    resolveMechanic: vi.fn().mockResolvedValue(MECHANIC_ID),
    getMechanicQueue: vi.fn().mockResolvedValue([]),
    getMechanicDayOverview: vi.fn(),
    getMechanicTaskDetail: vi.fn(),
    getMechanicTaskScope: vi.fn(),
    startTask: vi.fn(),
    switchTask: vi.fn(),
    pauseTask: vi.fn(),
    completeTask: vi.fn(),
    saveDiagnostics: vi.fn(),
    requestPart: vi.fn(),
    createMediaUploadPolicy: vi.fn(),
    saveMediaMetadata: vi.fn(),
    uploadVoiceNote: vi.fn(),
  };

  const baseDetail: MechanicTaskDetailDto = {
    taskId: TASK_ID,
    taskTitle: 'Oil change',
    taskStatus: WorkshopTaskStatus.IN_PROGRESS,
    hasOpenLaborEntry: true,
    laborStartedAt: null,
    laborMinutesTotal: 0,
    mechanicNotes: null,
    workshopNote: null,
    orderId: 'order-1',
    orderNumber: 'WO-2026-0001',
    reportedComplaint: null,
    odometer: 50000,
    vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2020 },
    bay: null,
    sequence: 1,
    scheduledDate: null,
    blockedByParts: false,
    lineItems: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const mockPartHandover = {
    receiveStagedPart: vi.fn(),
    receiveAllStagedParts: vi.fn(),
  };
  const mockInspectionService = {
    getTaskChecklistForMechanic: vi.fn(),
    updateTaskChecklistForMechanic: vi.fn(),
  };
  const mockPartSuggestions = { search: vi.fn() };
  const mockVehicleFiles = { getVehicleFile: vi.fn() };
  const mockCheckIns = { getCheckIn: vi.fn() };
  const mockFindingService = {
    submitFinding: vi.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MechanicController,
        { provide: PermissionResolver, useValue: {} },
        { provide: MechanicIdentityService, useValue: mockMechanicService },
        { provide: MechanicExecutionService, useValue: mockMechanicService },
        { provide: MechanicMediaService, useValue: mockMechanicService },
        { provide: MechanicVoiceNoteService, useValue: mockMechanicService },
        { provide: WorkshopInspectionService, useValue: mockInspectionService },
        { provide: MechanicFindingService, useValue: mockFindingService },
        { provide: MechanicPartHandoverService, useValue: mockPartHandover },
        {
          provide: MechanicPartSuggestionService,
          useValue: mockPartSuggestions,
        },
        { provide: MechanicVehicleFileService, useValue: mockVehicleFiles },
        { provide: MechanicCheckInService, useValue: mockCheckIns },
      ],
    }).compile();

    controller = module.get(MechanicController);
    vi.clearAllMocks();
    mockMechanicService.resolveMechanic.mockResolvedValue(MECHANIC_ID);
  });

  it('getQueue calls resolveMechanic then getMechanicQueue', async () => {
    mockMechanicService.getMechanicQueue.mockResolvedValue([]);
    mockMechanicService.getMechanicDayOverview.mockResolvedValue({
      planned: [],
      doneToday: [],
    });

    const result = await controller.getQueue();

    expect(mockMechanicService.resolveMechanic).toHaveBeenCalledTimes(1);
    expect(mockMechanicService.getMechanicQueue).toHaveBeenCalledWith(
      MECHANIC_ID,
    );
    expect(mockMechanicService.getMechanicDayOverview).toHaveBeenCalledWith(
      MECHANIC_ID,
      [],
    );
    expect(result).toEqual({
      data: [],
      planned: [],
      doneToday: [],
    } satisfies MechanicQueueResponseDto);
  });

  it('getTaskDetail calls resolveMechanic then getMechanicTaskDetail', async () => {
    mockMechanicService.getMechanicTaskDetail.mockResolvedValue(baseDetail);

    const result = await controller.getTaskDetail(TASK_ID);

    expect(mockMechanicService.resolveMechanic).toHaveBeenCalledTimes(1);
    expect(mockMechanicService.getMechanicTaskDetail).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
    );
    expect(result).toBe(baseDetail);
  });

  it('scopes mechanic checklist reads to the assigned task and its order site', async () => {
    mockMechanicService.getMechanicTaskScope.mockResolvedValue({
      orderId: 'order-1',
      siteId: 'site-order',
    });
    mockInspectionService.getTaskChecklistForMechanic.mockResolvedValue({
      id: 'inspection-1',
    });

    await expect(controller.getTaskChecklist(TASK_ID)).resolves.toEqual({
      id: 'inspection-1',
    });
    expect(mockMechanicService.getMechanicTaskScope).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
    );
    expect(
      mockInspectionService.getTaskChecklistForMechanic,
    ).toHaveBeenCalledWith('order-1', TASK_ID, 'site-order');
  });

  it('scopes mechanic checklist updates to the assigned task and its order site', async () => {
    mockMechanicService.getMechanicTaskScope.mockResolvedValue({
      orderId: 'order-1',
      siteId: 'site-order',
    });
    mockInspectionService.updateTaskChecklistForMechanic.mockResolvedValue({
      id: 'inspection-1',
    });
    const payload = { items: [{ id: 'item-1', passed: true }] };

    await expect(
      controller.updateTaskChecklist(TASK_ID, payload),
    ).resolves.toEqual({ id: 'inspection-1' });
    expect(
      mockInspectionService.updateTaskChecklistForMechanic,
    ).toHaveBeenCalledWith('order-1', TASK_ID, payload, 'site-order');
  });

  it('startTask calls resolveMechanic then startTask', async () => {
    mockMechanicService.startTask.mockResolvedValue(baseDetail);

    const result = await controller.startTask(TASK_ID, undefined);

    expect(mockMechanicService.resolveMechanic).toHaveBeenCalledTimes(1);
    expect(mockMechanicService.startTask).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
      false,
    );
    expect(result).toBe(baseDetail);
  });

  it('startTask passes clockIn through (AUT-1492)', async () => {
    mockMechanicService.startTask.mockResolvedValue(baseDetail);

    await controller.startTask(TASK_ID, { clockIn: true });

    expect(mockMechanicService.startTask).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
      true,
    );
  });

  it('switchTask calls resolveMechanic then switchTask with dto', async () => {
    mockMechanicService.switchTask.mockResolvedValue(baseDetail);
    const dto = {
      previousPauseReason: LaborPauseReason.SWITCHED_TO_HIGHER_PRIORITY,
    };

    const result = await controller.switchTask(TASK_ID, dto);

    expect(mockMechanicService.resolveMechanic).toHaveBeenCalledTimes(1);
    expect(mockMechanicService.switchTask).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
      dto,
    );
    expect(result).toBe(baseDetail);
  });

  it('pauseTask calls resolveMechanic then pauseTask with dto', async () => {
    mockMechanicService.pauseTask.mockResolvedValue(baseDetail);
    const dto = { pauseReason: LaborPauseReason.WAITING_PARTS };

    const result = await controller.pauseTask(TASK_ID, dto);

    expect(mockMechanicService.resolveMechanic).toHaveBeenCalledTimes(1);
    expect(mockMechanicService.pauseTask).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
      dto,
    );
    expect(result).toBe(baseDetail);
  });

  it('completeTask calls resolveMechanic then completeTask', async () => {
    mockMechanicService.completeTask.mockResolvedValue(baseDetail);

    const result = await controller.completeTask(TASK_ID);

    expect(mockMechanicService.resolveMechanic).toHaveBeenCalledTimes(1);
    expect(mockMechanicService.completeTask).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
    );
    expect(result).toBe(baseDetail);
  });

  it('saveDiagnostics calls resolveMechanic then saveDiagnostics with dto', async () => {
    const expected: SaveDiagnosticsResponseDto = {
      taskId: TASK_ID,
      mechanicNotes: 'Oil leak near valve cover.',
    };
    mockMechanicService.saveDiagnostics.mockResolvedValue(expected);
    const dto = { mechanicNotes: 'Oil leak near valve cover.' };

    const result = await controller.saveDiagnostics(TASK_ID, dto);

    expect(mockMechanicService.resolveMechanic).toHaveBeenCalledTimes(1);
    expect(mockMechanicService.saveDiagnostics).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
      dto,
    );
    expect(result).toBe(expected);
  });

  it('requestPart calls resolveMechanic then requestPart with dto', async () => {
    const expected: RequestPartResponseDto = {
      id: 'line-1',
      itemNo: 'OIL-5W30',
      description: '5W-30 Engine Oil 5L',
      qty: 2,
      partExecutionStatus: WorkshopPartLineExecutionStatus.PENDING_PICK,
    };
    mockMechanicService.requestPart.mockResolvedValue(expected);
    const dto = {
      itemNo: 'OIL-5W30',
      description: '5W-30 Engine Oil 5L',
      qty: 2,
    };

    const result = await controller.requestPart(TASK_ID, dto);

    expect(mockMechanicService.resolveMechanic).toHaveBeenCalledTimes(1);
    expect(mockMechanicService.requestPart).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
      dto,
    );
    expect(result).toBe(expected);
  });

  it('getTaskCheckIn resolves the mechanic and returns the check-in', async () => {
    mockCheckIns.getCheckIn.mockResolvedValue({ checkIn: null });

    const result = await controller.getTaskCheckIn(TASK_ID);

    expect(mockCheckIns.getCheckIn).toHaveBeenCalledWith(MECHANIC_ID, TASK_ID);
    expect(result).toEqual({ checkIn: null });
  });

  it('getTaskVehicleFile resolves the mechanic and returns the file', async () => {
    mockVehicleFiles.getVehicleFile.mockResolvedValue({ visits: [] });

    const result = await controller.getTaskVehicleFile(TASK_ID);

    expect(mockVehicleFiles.getVehicleFile).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
    );
    expect(result).toEqual({ visits: [] });
  });

  it('suggestParts resolves the mechanic and returns the suggestions', async () => {
    const data = [{ sku: 'OF-1', name: 'Ölfilter', ean: null, inStock: true }];
    mockPartSuggestions.search.mockResolvedValue(data);

    const result = await controller.suggestParts(TASK_ID, 'öl');

    expect(mockPartSuggestions.search).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
      'öl',
    );
    expect(result).toEqual({ data });
  });

  it('receiveAllParts books all staged lines out, then returns the refreshed detail', async () => {
    mockPartHandover.receiveAllStagedParts.mockResolvedValue(undefined);
    mockMechanicService.getMechanicTaskDetail.mockResolvedValue(baseDetail);

    const result = await controller.receiveAllParts(TASK_ID);

    expect(mockPartHandover.receiveAllStagedParts).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
    );
    expect(result).toBe(baseDetail);
  });

  it('receivePart books the staged line out, then returns the refreshed detail', async () => {
    mockPartHandover.receiveStagedPart.mockResolvedValue(undefined);
    mockMechanicService.getMechanicTaskDetail.mockResolvedValue(baseDetail);

    const result = await controller.receivePart(TASK_ID, 'line-1');

    expect(mockPartHandover.receiveStagedPart).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
      'line-1',
    );
    expect(mockMechanicService.getMechanicTaskDetail).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
    );
    expect(result).toBe(baseDetail);
  });

  it('createMediaUploadPolicy calls resolveMechanic then createMediaUploadPolicy', async () => {
    const expected: MediaUploadPolicyDto = {
      uploadUrl: 'https://storage.googleapis.com/bucket',
      formFields: { key: 'tenants/t1/orders/o1/tasks/t1/uuid.jpg' },
      storageBucket: 'workshop-media',
      storageKey: 'tenants/t1/orders/o1/tasks/t1/uuid.jpg',
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
    };
    mockMechanicService.createMediaUploadPolicy.mockResolvedValue(expected);
    const dto = { mimeType: 'image/jpeg' as const, sizeBytes: 1024 * 100 };

    const result = await controller.createMediaUploadPolicy(TASK_ID, dto);

    expect(mockMechanicService.resolveMechanic).toHaveBeenCalledTimes(1);
    expect(mockMechanicService.createMediaUploadPolicy).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
      dto,
    );
    expect(result).toBe(expected);
  });

  it('saveMediaMetadata calls resolveMechanic then saveMediaMetadata', async () => {
    const expected: WorkshopMediaDto = {
      id: 'media-1',
      workshopOrderId: 'order-1',
      workshopTaskId: TASK_ID,
      uploadedByEmployeeId: MECHANIC_ID,
      storageBucket: 'workshop-media',
      storageKey: 'tenants/t1/orders/o1/tasks/t1/uuid.jpg',
      urlStrategy: WorkshopMediaUrlStrategy.SIGNED,
      mimeType: 'image/jpeg',
      sizeBytes: 102400,
      durationSeconds: null,
      caption: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    mockMechanicService.saveMediaMetadata.mockResolvedValue(expected);
    const dto = {
      storageKey: 'tenants/t1/orders/o1/tasks/t1/uuid.jpg',
      storageBucket: 'workshop-media',
      mimeType: 'image/jpeg' as const,
      sizeBytes: 102400,
    };

    const result = await controller.saveMediaMetadata(TASK_ID, dto);

    expect(mockMechanicService.resolveMechanic).toHaveBeenCalledTimes(1);
    expect(mockMechanicService.saveMediaMetadata).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
      dto,
    );
    expect(result).toBe(expected);
  });

  it('uploadVoiceNote calls resolveMechanic then uploadVoiceNote with file', async () => {
    const expectedDraft = {
      text: 'Clutch bearing worn — replace.',
      detectedLanguage: 'en',
      provider: 'openai',
      model: 'whisper-1',
      durationSeconds: 9.3,
    };
    mockMechanicService.uploadVoiceNote = vi
      .fn()
      .mockResolvedValue(expectedDraft);

    const fakeFile = {
      fieldname: 'audio',
      originalname: 'note.webm',
      mimetype: 'audio/webm',
      buffer: Buffer.alloc(2048),
      size: 2048,
    } as Express.Multer.File;

    const result = await controller.uploadVoiceNote(TASK_ID, fakeFile);

    expect(mockMechanicService.resolveMechanic).toHaveBeenCalledTimes(1);
    expect(mockMechanicService.uploadVoiceNote).toHaveBeenCalledWith(
      MECHANIC_ID,
      TASK_ID,
      fakeFile,
    );
    expect(result).toBe(expectedDraft);
  });
});
