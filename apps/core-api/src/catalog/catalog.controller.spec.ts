import { beforeEach, describe, expect, it } from 'vitest';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { Test, TestingModule } from '@nestjs/testing';
import { CatalogController } from './catalog.controller.js';
import { CatalogExternalService } from './catalog-external.service.js';
import { CatalogService } from './catalog.service.js';
import { PurchasePriceInterceptor } from '../permissions/purchase-price-visibility.js';

const SWAGGER_API_RESPONSE = 'swagger/apiResponse';

describe('CatalogController', () => {
  let controller: CatalogController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [CatalogController],
      providers: [
        { provide: CatalogService, useValue: {} },
        { provide: CatalogExternalService, useValue: {} },
      ],
    })
      .overrideGuard(PermissionGuard)
      .useValue({ canActivate: () => true })
      .overrideInterceptor(PurchasePriceInterceptor)
      .useValue({})
      .compile();

    controller = module.get(CatalogController);
  });

  it('documents external search unauthorized and conflict responses', () => {
    const responses = Reflect.getMetadata(
      SWAGGER_API_RESPONSE,
      controller.externalSearch,
    ) as Record<string, unknown>;

    expect(responses?.['200']).toBeDefined();
    expect(responses?.['401']).toBeDefined();
    expect(responses?.['409']).toBeDefined();
  });
});
