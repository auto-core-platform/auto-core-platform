import { Module } from '@nestjs/common';
import { CommonModule } from '../common/index.js';
import { MechanicMediaStorage } from '../mechanic/mechanic-media.storage.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SiteModule } from '../site/site.module.js';
import { TyreMeasurementController } from './tyre-measurement.controller.js';
import { TyreMeasurementMediaService } from './tyre-measurement-media.service.js';
import { TyreMeasurementService } from './tyre-measurement.service.js';
import { TyreStorageMediaService } from './tyre-storage-media.service.js';

@Module({
  imports: [PrismaModule, CommonModule, SiteModule],
  controllers: [TyreMeasurementController],
  providers: [
    TyreMeasurementService,
    TyreMeasurementMediaService,
    TyreStorageMediaService,
    MechanicMediaStorage,
  ],
})
export class TyreMeasurementModule {}
