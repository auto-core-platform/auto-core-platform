import { ApiProperty } from '@nestjs/swagger';
import { WorkshopOrderPriority, WorkshopOrderStatus } from '@prisma/client';

export class WorkshopPickListVehicleDto {
  @ApiProperty()
  make!: string;

  @ApiProperty()
  model!: string;

  @ApiProperty({ type: Number })
  year!: number;

  @ApiProperty({ type: String, nullable: true })
  plate!: string | null;
}

export class WorkshopPickListQuantityDto {
  @ApiProperty()
  picked!: number;

  @ApiProperty()
  required!: number;
}

export class WorkshopPickListStagingDto {
  @ApiProperty({ description: 'Lines already staged or issued.' })
  done!: number;

  @ApiProperty({ description: 'Pickable lines without the cancelled ones.' })
  total!: number;

  @ApiProperty({
    description: 'Lines with something in the box, not fully staged yet.',
  })
  started!: number;

  @ApiProperty({ enum: ['open', 'partial', 'ready'] })
  state!: 'open' | 'partial' | 'ready';

  @ApiProperty({
    type: () => WorkshopPickListQuantityDto,
    required: false,
    description: 'Only for a single pickable line that is staged in part.',
  })
  quantity?: WorkshopPickListQuantityDto;
}

export class WorkshopPickListProgressDto {
  @ApiProperty({ description: 'Lines still to do.' })
  open!: number;

  @ApiProperty()
  total!: number;
}

/**
 * One row of the pick queue: only what the list shows (AUT-4116). No customer record, prices or costs; the pick
 * window loads the order itself.
 */
export class WorkshopPickListRowDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  order_number!: string;

  @ApiProperty({ enum: WorkshopOrderStatus })
  status!: WorkshopOrderStatus;

  @ApiProperty({ enum: WorkshopOrderPriority, nullable: true })
  priority!: WorkshopOrderPriority | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Company or person name; null for dealer stock.',
  })
  customer_name!: string | null;

  @ApiProperty({ type: () => WorkshopPickListVehicleDto })
  vehicle!: WorkshopPickListVehicleDto;

  @ApiProperty({ type: String, nullable: true })
  mechanic_name!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  scheduled_start_at!: Date | null;

  @ApiProperty({ type: String, nullable: true })
  staging_location_id!: string | null;

  @ApiProperty({
    description: 'Cancelled or stopped: the box only has to be put back.',
  })
  box_to_return!: boolean;

  @ApiProperty({ enum: ['PLANNED', 'RETURN'], nullable: true })
  pick_stage!: 'PLANNED' | 'RETURN' | null;

  @ApiProperty({ enum: ['WAITING', 'DECLINED'], nullable: true })
  pick_approval!: 'WAITING' | 'DECLINED' | null;

  @ApiProperty({ type: () => WorkshopPickListStagingDto })
  staging!: WorkshopPickListStagingDto;

  @ApiProperty({ type: () => WorkshopPickListProgressDto })
  progress!: WorkshopPickListProgressDto;
}
