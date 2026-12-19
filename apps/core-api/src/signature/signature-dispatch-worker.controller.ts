import {
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator.js';
import { CloudTasksWorkerGuard } from '../common/guards/cloud-tasks-worker.guard.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SignatureDispatchTaskGuard } from './signature-dispatch-task.guard.js';
import { SignatureDispatchService } from './signature-dispatch.service.js';

/**
 * Cloud Tasks entry point for one request. Public only at the Nest layer: both guards decide access, so there is
 * no public endpoint and no `SystemPrismaService` entry (ADR-0049 §5.1).
 */
@Controller('signature/requests')
@Public()
@UseGuards(CloudTasksWorkerGuard, SignatureDispatchTaskGuard)
export class SignatureDispatchWorkerController {
  constructor(
    private readonly dispatch: SignatureDispatchService,
    private readonly tenantContext: TenantContextService,
  ) {}

  @Post(':signatureRequestId/dispatch/worker')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiExcludeEndpoint()
  async run(@Param('signatureRequestId') signatureRequestId: string) {
    await this.dispatch.dispatch(
      signatureRequestId,
      await this.tenantContext.getTenantId(),
    );
  }
}
