import { Module } from '@nestjs/common';
import { DashboardWidgetsController } from './dashboard-widgets.controller.js';
import { DashboardWidgetsService } from './dashboard-widgets.service.js';

@Module({
  controllers: [DashboardWidgetsController],
  providers: [DashboardWidgetsService],
})
export class DashboardWidgetsModule {}
