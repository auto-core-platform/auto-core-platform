import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { SiteContextService } from '../site/site-context.service.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { MechanicAccessible } from '../common/decorators/mechanic-accessible.decorator.js';
import {
  CreateVehicleCampaignDto,
  CreateVehicleNoticeDto,
  ListOpenVehicleNoticesQueryDto,
  ListVehicleNoticesQueryDto,
  OpenVehicleNoticeMakesResponseDto,
  OpenVehicleNoticesResponseDto,
  ResolveVehicleNoticeDto,
  UpdateVehicleNoticeDto,
  VehicleNoticeResponseDto,
  VehicleNoticesResponseDto,
} from './dto/vehicle-notice.dto.js';
import { VehicleNoticeContactService } from './vehicle-notice-contact.service.js';
import { VehicleNoticeService } from './vehicle-notice.service.js';

@ApiTags('Vehicles')
@Controller()
@UseGuards(PermissionGuard)
export class VehicleNoticeController {
  constructor(
    private readonly notices: VehicleNoticeService,
    private readonly siteContext: SiteContextService,
    private readonly contacts: VehicleNoticeContactService,
  ) {}

  @Get('vehicle-notices/open/makes')
  @ApiForbiddenResponse({ description: 'Role may not plan open campaigns' })
  @ApiOperation({ summary: 'List makes that occur in open campaigns/recalls' })
  @ApiOkResponse({ type: OpenVehicleNoticeMakesResponseDto })
  listOpenMakes() {
    return this.notices.listOpenMakes();
  }

  @Get('vehicle-notices/open')
  @ApiForbiddenResponse({ description: 'Role may not plan open campaigns' })
  @ApiOperation({
    summary: 'List open campaigns and recalls across vehicles for planning',
  })
  @ApiOkResponse({ type: OpenVehicleNoticesResponseDto })
  async listOpen(@Query() query: ListOpenVehicleNoticesQueryDto) {
    const activeSiteId = await this.siteContext.resolveSiteId();
    const list = await this.notices.listOpen(query, activeSiteId);
    return {
      ...list,
      data: await this.contacts.withContact(list.data, activeSiteId),
    };
  }

  @Get('vehicles/:vehicleId/notices')
  @MechanicAccessible()
  @ApiOperation({ summary: 'List vehicle notices, open ones first' })
  @ApiOkResponse({ type: VehicleNoticesResponseDto })
  @ApiNotFoundResponse({ description: 'Vehicle was not found' })
  list(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Query() query: ListVehicleNoticesQueryDto,
  ) {
    return this.notices.list(vehicleId, query.status);
  }

  @Post('vehicles/:vehicleId/notices')
  @ApiOperation({ summary: 'Add a remark or warning to a vehicle' })
  @ApiCreatedResponse({ type: VehicleNoticeResponseDto })
  @ApiForbiddenResponse({ description: 'Role may not modify notices' })
  create(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Body() dto: CreateVehicleNoticeDto,
  ) {
    return this.notices.create(vehicleId, dto);
  }

  @Post('vehicles/:vehicleId/campaigns')
  @ApiOperation({ summary: 'Assign a recall or campaign to a vehicle' })
  @ApiCreatedResponse({ type: VehicleNoticeResponseDto })
  @ApiForbiddenResponse({ description: 'Role may not create campaigns' })
  @ApiNotFoundResponse({ description: 'Vehicle was not found' })
  @ApiConflictResponse({ description: 'Code already assigned to the vehicle' })
  createCampaign(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Body() dto: CreateVehicleCampaignDto,
  ) {
    return this.notices.createCampaign(vehicleId, dto);
  }

  @Patch('vehicles/:vehicleId/notices/:noticeId')
  @ApiOperation({ summary: 'Edit an open remark or warning' })
  @ApiOkResponse({ type: VehicleNoticeResponseDto })
  @ApiForbiddenResponse({ description: 'Role may not modify notices' })
  @ApiUnprocessableEntityResponse({ description: 'Notice is not editable' })
  update(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Param('noticeId', ResourceIdPipe) noticeId: string,
    @Body() dto: UpdateVehicleNoticeDto,
  ) {
    return this.notices.update(vehicleId, noticeId, dto);
  }

  @Post('vehicles/:vehicleId/notices/:noticeId/resolve')
  @ApiOperation({
    summary: 'Mark a notice done or dismissed, linking the workshop order',
  })
  @ApiOkResponse({ type: VehicleNoticeResponseDto })
  @ApiForbiddenResponse({ description: 'Role may not modify notices' })
  @ApiConflictResponse({ description: 'The notice is already resolved' })
  @ApiUnprocessableEntityResponse({
    description: 'Order belongs to another vehicle',
  })
  async resolve(
    @Param('vehicleId', ResourceIdPipe) vehicleId: string,
    @Param('noticeId', ResourceIdPipe) noticeId: string,
    @Body() dto: ResolveVehicleNoticeDto,
  ) {
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    return this.notices.resolve(vehicleId, noticeId, dto, authorizedSiteIds);
  }
}
