import {
  Body,
  Controller,
  Get,
  Logger,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import {
  AssignBoardDto,
  BoardActiveQueryDto,
  BoardActiveResponseDto,
  RegisterIntakeDto,
  ReassignBoardDto,
  ReassignBoardPreviewDto,
  ReassignBoardQueryDto,
  ReassignBoardResponseDto,
  WorkshopResourcesResponseDto,
  WorkshopSearchResponseDto,
} from './dto/index.js';
import { VehicleListItemDto } from '../vehicle/dto/vehicle-response.dto.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import * as board from './workshop-board.service.js';
import * as reassign from './workshop-board-reassign.service.js';
import * as intake from './workshop-intake.service.js';

@ApiTags('Workshop')
@Controller('workshop')
@UseGuards(PermissionGuard)
export class WorkshopController {
  private readonly logger = new Logger(WorkshopController.name);

  constructor(
    private readonly boardService: board.WorkshopBoardService,
    private readonly intakeService: intake.WorkshopIntakeService,
    private readonly reassignService: reassign.WorkshopBoardReassignService,
  ) {
    this.logAction('initialized');
  }

  private logAction(action: string) {
    this.logger.debug(action);
  }

  @Post('register')
  @ApiCreatedResponse({ type: VehicleListItemDto })
  register(@Body() dto: RegisterIntakeDto) {
    this.logAction('register');
    return this.intakeService.register(dto);
  }

  @Get('search')
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiOkResponse({ type: WorkshopSearchResponseDto })
  search(@Query('q') q: string = '') {
    this.logAction('search');
    return this.intakeService.search(q);
  }

  @Get('resources')
  @ApiOkResponse({ type: WorkshopResourcesResponseDto })
  getBoardResources(@Query() query: BoardActiveQueryDto) {
    this.logAction('getBoardResources');
    return this.boardService.getBoardResources(query.date);
  }

  @Get('board/active')
  @ApiOkResponse({ type: BoardActiveResponseDto })
  getBoardActive(@Query() query: BoardActiveQueryDto) {
    this.logAction('getBoardActive');
    return this.boardService.getBoardActive(
      query.date,
      query.includeDone === 'true',
    );
  }

  @Patch('board/assign')
  @ApiOkResponse({ description: 'Updated workshop order assignment.' })
  assignBoard(@Body() dto: AssignBoardDto) {
    this.logAction('assignBoard');
    return this.boardService.assignBoard(dto);
  }

  @Get('board/reassign')
  @ApiOkResponse({ type: ReassignBoardPreviewDto })
  getReassignPreview(@Query() query: ReassignBoardQueryDto) {
    this.logAction('getReassignPreview');
    return this.reassignService.preview(query.mechanicId, query.date);
  }

  @Post('board/reassign')
  @ApiCreatedResponse({ type: ReassignBoardResponseDto })
  reassignBoard(@Body() dto: ReassignBoardDto) {
    this.logAction('reassignBoard');
    return this.reassignService.reassign(dto);
  }
}
