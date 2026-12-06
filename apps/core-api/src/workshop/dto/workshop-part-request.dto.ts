import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class WorkshopPartRequestDto {
  @ApiProperty()
  lineItemId!: string;

  @ApiProperty()
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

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
