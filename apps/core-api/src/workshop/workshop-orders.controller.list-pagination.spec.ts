import { WorkshopOrdersController } from './workshop-orders.controller.js';

describe('WorkshopOrdersController page-mode pagination (AUT-2619)', () => {
  const intakeService = { findAll: jest.fn().mockResolvedValue({}) };
  const controller = new WorkshopOrdersController(
    intakeService as never,
    {} as never,
    {} as never,
  );

  beforeEach(() => {
    intakeService.findAll.mockClear();
  });

  it('rejects limit in page mode instead of ignoring it', () => {
    expect(() => controller.findAll({ limit: '10' })).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'INVALID_PAGINATION' }),
      }),
    );
    expect(intakeService.findAll).not.toHaveBeenCalled();
  });
});
