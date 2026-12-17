import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { DemoAgentController } from './demo-agent.controller.js';
import { DemoAgentService } from './demo-agent.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [DemoAgentController],
  providers: [DemoAgentService],
})
export class DemoAgentModule {}
