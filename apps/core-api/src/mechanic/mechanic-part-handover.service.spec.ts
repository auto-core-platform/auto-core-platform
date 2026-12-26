import { jest } from '@jest/globals';
import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, WorkshopTaskStatus } from '@prisma/client';

const executeConsumeReservation =
  jest.fn<(...args: unknown[]) => Promise<unknown>>();
jest.unstable_mockModule(
  '../parts-requisition/parts-requisition-lifecycle.helpers.js',
  () => ({ executeConsumeReservation }),
);
const { MechanicPartHandoverService } =
  await import('./mechanic-part-handover.service.js');

const TENANT_ID = 'tenant-1';
const SITE_ID = 'site-1';
const MECHANIC_ID = 'mechanic-1';
const TASK_ID = 'task-1';
const LINE_ID = 'line-1';

describe('MechanicPartHandoverService', () => {
  const tx = {
    invoiceItem: { findFirst: jest.fn<(...args: unknown[]) => Promise<unknown>>() },
    workshopTask: {
      findFirst: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    workshopTaskLineItem: {
      findFirst: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      findMany: jest.fn(async () => []),
      updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    auditLog: { create: jest.fn<(...args: unknown[]) => Promise<unknown>>() },
    partsReservation: {
      findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
  };
  const prisma = {
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const ledger = {};
  const service = new MechanicPartHandoverService(
    prisma as never,
    {
      getTenantId: jest
        .fn<() => Promise<string>>()
        .mockResolvedValue(TENANT_ID),
    } as never,
    { memberSiteIds: () => Promise.resolve([SITE_ID, 'site-2']) } as never,
    ledger as never,
  );

  const assignedTask = (overrides: Record<string, unknown> = {}) => ({
    id: TASK_ID,
    status: WorkshopTaskStatus.IN_PROGRESS,
    mechanic_id: MECHANIC_ID,
    bay_id: null,
    workshop_order: { site_id: 'site-1', mechanic_id: null, bay_id: null },
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    tx.workshopTask.findFirst.mockResolvedValue(assignedTask());
    tx.workshopTaskLineItem.findFirst.mockResolvedValue({ id: LINE_ID });
  });

  it('consumes the full staged quantity of the line (tenant-scoped)', async () => {
    tx.partsReservation.findMany.mockResolvedValue([
      { id: 'res-1', quantity_staged: new Prisma.Decimal(1) },
      { id: 'res-2', quantity_staged: new Prisma.Decimal(1.5) },
    ]);

    await service.receiveStagedPart(MECHANIC_ID, TASK_ID, LINE_ID);

    expect(tx.partsReservation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: TENANT_ID,
          workshop_task_line_item_id: LINE_ID,
        }),
      }),
    );
    expect(executeConsumeReservation).toHaveBeenCalledWith(
      tx,
      TENANT_ID,
      SITE_ID,
      'res-1',
      { quantity: 2.5 },
      ledger,
    );
  });

  it('books against the site of the order when it is a member site other than the first (AUT-2705)', async () => {
    tx.workshopTask.findFirst.mockResolvedValue(
      assignedTask({
        workshop_order: { site_id: 'site-2', mechanic_id: null, bay_id: null },
      }),
    );
    tx.partsReservation.findMany.mockResolvedValue([
      { id: 'res-1', quantity_staged: new Prisma.Decimal(1) },
    ]);

    await service.receiveStagedPart(MECHANIC_ID, TASK_ID, LINE_ID);

    expect(executeConsumeReservation).toHaveBeenCalledWith(
      tx,
      TENANT_ID,
      'site-2',
      'res-1',
      { quantity: 1 },
      ledger,
    );
  });

  it('answers 404 and consumes nothing for an order at a site without membership (AUT-2705)', async () => {
    tx.workshopTask.findFirst.mockResolvedValue(
      assignedTask({
        workshop_order: { site_id: 'site-9', mechanic_id: null, bay_id: null },
      }),
    );

    await expect(
      service.receiveStagedPart(MECHANIC_ID, TASK_ID, LINE_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(executeConsumeReservation).not.toHaveBeenCalled();
  });

  it('rejects a known line with nothing staged as 422 PART_NOT_STAGED', async () => {
    tx.partsReservation.findMany.mockResolvedValue([]);

    const error = await service
      .receiveStagedPart(MECHANIC_ID, TASK_ID, LINE_ID)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect((error as UnprocessableEntityException).getResponse()).toMatchObject(
      { code: 'PART_NOT_STAGED' },
    );
    expect(executeConsumeReservation).not.toHaveBeenCalled();
  });

  it('rejects an unknown or foreign line as 404 TASK_LINE_NOT_FOUND', async () => {
    tx.workshopTaskLineItem.findFirst.mockResolvedValue(null);

    const error = await service
      .receiveStagedPart(MECHANIC_ID, TASK_ID, LINE_ID)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).getResponse()).toMatchObject({
      code: 'TASK_LINE_NOT_FOUND',
    });
    expect(tx.workshopTaskLineItem.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: LINE_ID,
          workshop_task_id: TASK_ID,
          tenant_id: TENANT_ID,
        }),
      }),
    );
    expect(tx.partsReservation.findMany).not.toHaveBeenCalled();
    expect(executeConsumeReservation).not.toHaveBeenCalled();
  });

  it('rejects a task that is not assigned to the mechanic', async () => {
    tx.workshopTask.findFirst.mockResolvedValue(
      assignedTask({ mechanic_id: 'someone-else' }),
    );

    await expect(
      service.receiveStagedPart(MECHANIC_ID, TASK_ID, LINE_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(executeConsumeReservation).not.toHaveBeenCalled();
  });

  it('rejects a task that is already done', async () => {
    tx.workshopTask.findFirst.mockResolvedValue(
      assignedTask({ status: WorkshopTaskStatus.DONE }),
    );

    await expect(
      service.receiveStagedPart(MECHANIC_ID, TASK_ID, LINE_ID),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  describe('receiveAllStagedParts (AUT-2308)', () => {
    it('books every staged line of the task once (tenant-scoped, one transaction)', async () => {
      tx.partsReservation.findMany
        .mockResolvedValueOnce([
          { workshop_task_line_item_id: 'line-a' },
          { workshop_task_line_item_id: 'line-a' },
          { workshop_task_line_item_id: 'line-b' },
        ])
        .mockResolvedValueOnce([
          { id: 'res-a', quantity_staged: new Prisma.Decimal(1) },
        ])
        .mockResolvedValueOnce([
          { id: 'res-b', quantity_staged: new Prisma.Decimal(2) },
        ]);

      await service.receiveAllStagedParts(MECHANIC_ID, TASK_ID);

      expect(tx.partsReservation.findMany).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: TENANT_ID }),
        }),
      );
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(executeConsumeReservation).toHaveBeenCalledTimes(2);
      expect(executeConsumeReservation).toHaveBeenCalledWith(
        tx,
        TENANT_ID,
        SITE_ID,
        'res-b',
        { quantity: 2 },
        ledger,
      );
    });

    it('rejects with 422 when nothing is staged for the task', async () => {
      tx.partsReservation.findMany.mockResolvedValue([]);

      await expect(
        service.receiveAllStagedParts(MECHANIC_ID, TASK_ID),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(executeConsumeReservation).not.toHaveBeenCalled();
    });

    it('refuses a mechanic the task is not assigned to (404)', async () => {
      tx.workshopTask.findFirst.mockResolvedValue(
        assignedTask({ mechanic_id: 'someone-else' }),
      );

      await expect(
        service.receiveAllStagedParts(MECHANIC_ID, TASK_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(tx.partsReservation.findMany).not.toHaveBeenCalled();
    });
  });

  describe('cancelPartRequest', () => {
    it('cancels the open request of the assigned mechanic and audits it', async () => {
      tx.workshopTaskLineItem.findFirst.mockResolvedValue({
        id: LINE_ID,
        description: 'Wischerblatt',
        quantity: 1,
        catalog_item_id: null,
        part_execution_status: 'REQUESTED',
        workshop_task_id: TASK_ID,
        workshop_task: { workshop_order_id: 'wo-1' },
      });
      tx.workshopTaskLineItem.updateMany.mockResolvedValue({ count: 1 });

      await service.cancelPartRequest(MECHANIC_ID, TASK_ID, LINE_ID);

      expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { part_execution_status: 'CANCELLED' },
        }),
      );
      expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    });

    it('refuses a mechanic the task is not assigned to (404) and cancels nothing', async () => {
      tx.workshopTask.findFirst.mockResolvedValue(
        assignedTask({ mechanic_id: 'someone-else' }),
      );

      await expect(
        service.cancelPartRequest(MECHANIC_ID, TASK_ID, LINE_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(tx.workshopTaskLineItem.updateMany).not.toHaveBeenCalled();
      expect(tx.auditLog.create).not.toHaveBeenCalled();
    });
  });
});
