import { HttpStatus, UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { ScannerAuthGuard } from './scanner-auth.guard.js';

describe('ScannerAuthGuard 401 log throttling (S26)', () => {
  it('caps repeated unauthorized log writes per integration within one minute', async () => {
    const record = jest.fn().mockResolvedValue(undefined);
    const verify = jest.fn().mockResolvedValue({
      status: 'unauthorized',
      principal: {
        tenantId: '00000000-0000-4000-8000-000000000001',
        integrationId: 'int-1',
        log: {},
      },
    });
    const guard = new ScannerAuthGuard(
      { verify } as never,
      { setAuthenticatedUser: jest.fn() } as never,
      { record } as never,
    );
    const basic = Buffer.from(
      'scn_00000000-0000-4000-8000-000000000001_000000000001:wrong',
    ).toString('base64');
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          headers: { authorization: `Basic ${basic}` },
          scannerAuthenticationToken: 'tok-1',
        }),
        getResponse: () => ({ setHeader: jest.fn() }),
      }),
    } as unknown as ExecutionContext;

    for (let i = 0; i < 20; i += 1) {
      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    }

    expect(record).toHaveBeenCalledTimes(15);
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ integrationId: 'int-1' }),
      HttpStatus.UNAUTHORIZED,
    );
  });
});
