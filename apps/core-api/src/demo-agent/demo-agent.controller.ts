import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  DemoAgentDemoIdsDto,
  DemoAgentSessionResponseDto,
} from './dto/demo-agent-session.dto.js';
import { DemoAgentService } from './demo-agent.service.js';

@ApiTags('demo-agent')
@Controller('demo-agent')
@UseGuards(PermissionGuard)
export class DemoAgentController {
  constructor(private readonly demoAgentService: DemoAgentService) {}

  @Post('session')
  @HttpCode(200)
  @ApiOkResponse({ type: DemoAgentSessionResponseDto })
  @ApiServiceUnavailableResponse({
    description: 'ELEVENLABS_API_KEY or ELEVENLABS_DEMO_AGENT_ID is not set.',
  })
  @ApiBadGatewayResponse({
    description: 'ElevenLabs did not issue a conversation token.',
  })
  createSession(): Promise<DemoAgentSessionResponseDto> {
    return this.demoAgentService.createSession();
  }

  @Get('demo-ids')
  @ApiOkResponse({ type: DemoAgentDemoIdsDto })
  getDemoIds(): Promise<DemoAgentDemoIdsDto> {
    return this.demoAgentService.getDemoIds();
  }
}
