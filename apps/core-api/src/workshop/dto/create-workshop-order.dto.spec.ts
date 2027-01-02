import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { WorkshopOrderPurpose, WorkshopOrderStatus } from '@prisma/client';
import { CreateWorkshopOrderDto } from './create-workshop-order.dto.js';

const vehicleId = '550e8400-e29b-41d4-a716-446655440000';
const customerId = '550e8400-e29b-41d4-a716-446655440001';

describe('CreateWorkshopOrderDto', () => {
  it('accepts SCHEDULED as create status', async () => {
    const dto = plainToInstance(CreateWorkshopOrderDto, {
      vehicleId,
      customerId,
      status: WorkshopOrderStatus.SCHEDULED,
      bayId: '550e8400-e29b-41d4-a716-446655440002',
      scheduledStartAt: '2026-08-21T08:00:00.000Z',
      scheduledEndAt: '2026-08-21T09:00:00.000Z',
    });

    await expect(validate(dto)).resolves.toEqual([]);
  });

  it('rejects IN_PROGRESS as create status', async () => {
    const dto = plainToInstance(CreateWorkshopOrderDto, {
      vehicleId,
      customerId,
      odometer: 1,
      fuelLevel: 10,
      status: WorkshopOrderStatus.IN_PROGRESS,
    });

    const errors = await validate(dto);

    expect(errors.some((error) => error.property === 'status')).toBe(true);
  });

  it('accepts a §57a order without odometer and fuel level', async () => {
    const dto = plainToInstance(CreateWorkshopOrderDto, {
      vehicleId,
      customerId,
      createPickerlTask: true,
    });

    await expect(validate(dto)).resolves.toEqual([]);
  });

  it('still rejects an invalid odometer on a §57a order', async () => {
    const dto = plainToInstance(CreateWorkshopOrderDto, {
      vehicleId,
      customerId,
      createPickerlTask: true,
      odometer: -5,
    });

    const errors = await validate(dto);

    expect(errors.some((error) => error.property === 'odometer')).toBe(true);
  });

  it('accepts a stock prep without a fuel level', async () => {
    const dto = plainToInstance(CreateWorkshopOrderDto, {
      vehicleId,
      purpose: WorkshopOrderPurpose.STOCK_PREP,
      odometer: 21800,
    });

    await expect(validate(dto)).resolves.toEqual([]);
  });

  it('still requires a fuel level for a customer repair', async () => {
    const dto = plainToInstance(CreateWorkshopOrderDto, {
      vehicleId,
      customerId,
      odometer: 1,
    });

    const errors = await validate(dto);

    expect(errors.some((error) => error.property === 'fuelLevel')).toBe(true);
  });
});
