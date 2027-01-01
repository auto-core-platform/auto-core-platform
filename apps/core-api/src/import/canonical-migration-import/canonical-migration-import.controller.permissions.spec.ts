import type { NestInterceptor, Type } from '@nestjs/common';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants.js';
import { Test } from '@nestjs/testing';
import { expect, it, jest } from '@jest/globals';
import type { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { PermissionResolver } from '../../permissions/permission-resolver.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CanonicalMigrationBundleService } from './canonical-migration-bundle.service.js';
import { CanonicalMigrationImportController } from './canonical-migration-import.controller.js';
import type { LegacyRole } from '../../permissions/operation-types.js';
import { memberRow } from '../../permissions/member-row.spec.support.js';

it('denies SALES before Multer reads a migration bundle and lets ADMIN reach validation', async () => {
  const handler =
    CanonicalMigrationImportController.prototype.validateCanonicalMigration;
  const [upload] = Reflect.getMetadata(
    INTERCEPTORS_METADATA,
    handler,
  ) as Type<NestInterceptor>[];
  const intercept = jest.spyOn(
    upload.prototype as NestInterceptor,
    'intercept',
  );
  let role: LegacyRole = 'SALES';
  const validateBundle = jest.fn();
  const moduleRef = await Test.createTestingModule({
    controllers: [CanonicalMigrationImportController],
    providers: [
      PermissionResolver,
      {
        provide: PrismaService,
        useValue: {
          tenantMember: {
            findFirst: async () => memberRow(role),
          },
        },
      },
      {
        provide: CanonicalMigrationBundleService,
        useValue: { validateBundle },
      },
    ],
  }).compile();
  const app = moduleRef.createNestApplication();
  app.use((req: Request, _res: Response, next: NextFunction) => {
    Object.assign(req, { user: { tenantId: 'tenant', userId: 'user', role } });
    next();
  });
  try {
    await app.init();
    const server = app.getHttpServer() as Parameters<typeof request>[0];
    const submit = () =>
      request(server)
        .post('/imports/canonical-migration/validate')
        .attach('manifest', Buffer.from('invalid JSON'), 'manifest.json');

    await submit().expect(403);
    expect(intercept).not.toHaveBeenCalled();
    expect(validateBundle).not.toHaveBeenCalled();

    role = 'ADMIN';
    await submit().expect(400);
    expect(intercept).toHaveBeenCalledTimes(1);
  } finally {
    intercept.mockRestore();
    await app.close();
  }
});
