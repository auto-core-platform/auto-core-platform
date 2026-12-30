import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsUUID } from 'class-validator';

export class WorkshopPartRequestDto {
  @ApiProperty()
  lineItemId!: string;

  @ApiProperty()
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ description: 'Make and model, empty when unknown.' })
  vehicleName!: string;

  @ApiProperty({ type: String, nullable: true })
  plate!: string | null;

  @ApiProperty()
  taskId!: string;

  @ApiProperty()
  taskTitle!: string;

  @ApiProperty()
  itemNo!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  qty!: number;

  @ApiProperty({ type: String, nullable: true })
  mechanicName!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  requestedAt!: string;

  @ApiProperty({ enum: ['REQUESTED', 'CANCELLED'] })
  status!: 'REQUESTED' | 'CANCELLED';

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the request was cancelled (CANCELLED rows only).',
  })
  cancelledAt!: string | null;

  @ApiProperty({
    type: String,
    enum: ['SERVICE_ADVISOR', 'MECHANIC'],
    nullable: true,
    description: 'Who wrote the part (open rows only).',
  })
  source!: 'SERVICE_ADVISOR' | 'MECHANIC' | null;
}

export class WorkshopPartRequestListQueryDto {
  @ApiProperty({
    required: false,
    enum: ['open', 'cancelled'],
    description:
      'open (default): requests nobody handled yet; cancelled: requests cancelled within the last 7 days.',
  })
  @IsOptional()
  @IsIn(['open', 'cancelled'])
  status?: 'open' | 'cancelled';
}

export class WorkshopPartRequestListDto {
  @ApiProperty({ type: [WorkshopPartRequestDto] })
  data!: WorkshopPartRequestDto[];
}

export class AssignWorkshopPartRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  catalogItemId!: string;
}

export class SetWorkshopPartPickExclusionDto {
  @ApiProperty({
    description: 'true: external part or cost line, not picked; false: undo',
  })
  @IsBoolean()
  excluded!: boolean;
}
