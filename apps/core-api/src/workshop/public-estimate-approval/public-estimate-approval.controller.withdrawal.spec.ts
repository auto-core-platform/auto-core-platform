import type { Request } from 'express';
import { asFake } from '../../invoices/invoice-fixtures.spec.support.js';
import { PublicEstimateApprovalController } from './public-estimate-approval.controller.js';

describe('PublicEstimateApprovalController withdrawal (AUT-4239)', () => {
  const status = { withdrawal: null };
  const withdrawals = {
    status: jest.fn().mockResolvedValue(status),
    withdraw: jest.fn().mockResolvedValue(status),
  };
  const controller = new PublicEstimateApprovalController(
    {} as never,
    withdrawals as never,
  );

  it('reads the period of the link', async () => {
    await expect(controller.readWithdrawal('token-1')).resolves.toBe(status);
    expect(withdrawals.status).toHaveBeenCalledWith('token-1');
  });

  it('withdraws with the address and browser of the request', async () => {
    const request = asFake<Request>({
      ip: '203.0.113.7',
      headers: { 'user-agent': 'FakeBrowser/1.0' },
    });

    await expect(controller.withdraw('token-1', request)).resolves.toBe(status);
    expect(withdrawals.withdraw).toHaveBeenCalledWith('token-1', {
      ip: '203.0.113.7',
      userAgent: 'FakeBrowser/1.0',
      acceptLanguage: null,
    });
  });
});
