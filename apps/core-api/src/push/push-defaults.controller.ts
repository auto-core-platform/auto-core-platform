import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { EmployeeRole } from '@prisma/client';
import {
  PushRoleDefaultDto,
  PushTeamMemberDto,
  UpdatePushRoleDefaultDto,
} from './dto/push.dto.js';
import { PUSH_DEFAULT_ROLES } from './push.constants.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PushDefaultsService } from './push-defaults.service.js';

/** Admin side of the notification settings: tenant defaults per role and who has what (AUT-2214). */
@ApiTags('push')
@UseGuards(PermissionGuard)
@Controller('v1/push')
export class PushDefaultsController {
  constructor(private readonly defaults: PushDefaultsService) {}

  @Get('role-defaults')
  @ApiOperation({ summary: 'Push events that are on by default per role' })
  @ApiOkResponse({ type: [PushRoleDefaultDto] })
  getRoleDefaults() {
    return this.defaults.listRoleDefaults();
  }

  @Put('role-defaults/:role')
  @ApiOperation({
    summary: 'Replace the default push events of one role',
    description:
      'Applies to everyone in the role who never saved their own push settings.',
  })
  @ApiParam({ name: 'role', enum: PUSH_DEFAULT_ROLES })
  @ApiOkResponse({ type: PushRoleDefaultDto })
  updateRoleDefault(
    @Param('role', new ParseEnumPipe(EmployeeRole)) role: EmployeeRole,
    @Body() dto: UpdatePushRoleDefaultDto,
  ) {
    return this.defaults.updateRoleDefault(role, dto);
  }

  @Get('team')
  @ApiOperation({
    summary: 'Team overview: device registered and active events per person',
  })
  @ApiOkResponse({ type: [PushTeamMemberDto] })
  getTeamOverview() {
    return this.defaults.teamOverview();
  }
}
