import {
  All,
  Controller,
  NotFoundException,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../common/decorators/public.decorator.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { LaborRateChangeApplier } from '../labor/labor-rate-change.applier.js';
import { AuthService } from '../auth/auth.service.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { McpAuthorization } from './mcp.authorization.js';
import { isMcpServerEnabled } from './mcp.config.js';
import { McpSessionService } from './mcp-session.service.js';

type McpRequest = Request & { user?: AuthenticatedUser; body?: unknown };

@Controller('mcp')
export class McpController {
  constructor(
    private readonly authService: AuthService,
    private readonly mcpSessions: McpSessionService,
    private readonly tenantContext: TenantContextService,
    private readonly authorization: McpAuthorization,
    private readonly laborRates: LaborRateChangeApplier,
  ) {}

  @Public()
  @All()
  async handleMcp(@Req() req: McpRequest, @Res() res: Response): Promise<void> {
    if (!isMcpServerEnabled()) {
      throw new NotFoundException();
    }

    const user = await this.resolveUser(req);
    await this.authorization.assertTenantAccess(user);
    // AUT-3443: the global interceptor runs before this route knows its tenant.
    if (user.tenantId) await this.laborRates.applyFor(user.tenantId);

    await this.mcpSessions.handleHttpRequest(req, res, req.body, user);
  }

  private async resolveUser(req: McpRequest): Promise<AuthenticatedUser> {
    if (req.user?.tenantId) {
      this.tenantContext.setAuthenticatedUser(req.user);
      return req.user;
    }

    const authorization = req.headers.authorization;
    if (!authorization) {
      throw new UnauthorizedException();
    }

    const user = await this.authService.authenticateBearerToken(authorization);
    req.user = user;
    if (user.tenantId) {
      this.tenantContext.setAuthenticatedUser(user);
    }
    return user;
  }
}
