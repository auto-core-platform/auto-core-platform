import { ApiProperty } from '@nestjs/swagger';
import { WorkshopOrderStatus } from '@prisma/client';
import { CustomerResponseDto } from '../../customer/dto/customer-response.dto.js';
import { VehicleResponseDto } from '../../vehicle/dto/vehicle-response.dto.js';

export class WorkshopSearchActiveOrderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  order_number!: string;

  @ApiProperty({ enum: WorkshopOrderStatus, enumName: 'WorkshopOrderStatus' })
  status!: WorkshopOrderStatus;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  scheduled_start_at!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  updated_at!: string;
}

export class WorkshopSearchLastVisitDto {
  @ApiProperty({ type: String, format: 'date-time' })
  date!: string;

  @ApiProperty({ type: Number, nullable: true })
  odometer!: number | null;
}

class WorkshopSearchVehicleStateDto extends VehicleResponseDto {
  @ApiProperty({
    type: () => WorkshopSearchActiveOrderDto,
    required: true,
    nullable: true,
  })
  active_order!: WorkshopSearchActiveOrderDto | null;

  @ApiProperty({
    type: () => [WorkshopSearchActiveOrderDto],
    description: 'All live orders of the vehicle, `active_order` first.',
  })
  active_orders!: WorkshopSearchActiveOrderDto[];

  @ApiProperty({
    type: () => WorkshopSearchLastVisitDto,
    required: true,
    nullable: true,
  })
  last_visit!: WorkshopSearchLastVisitDto | null;
}

export class WorkshopSearchVehicleDto extends WorkshopSearchVehicleStateDto {
  @ApiProperty({
    type: () => CustomerResponseDto,
    required: true,
    nullable: true,
  })
  declare customer: CustomerResponseDto | null;
}

export class WorkshopSearchCustomerVehicleDto extends WorkshopSearchVehicleStateDto {}

export class WorkshopSearchCustomerDto extends CustomerResponseDto {
  @ApiProperty({ type: [WorkshopSearchCustomerVehicleDto] })
  vehicles!: WorkshopSearchCustomerVehicleDto[];
}

export class WorkshopSearchHitsDto {
  @ApiProperty({ type: [WorkshopSearchVehicleDto] })
  vehicles!: WorkshopSearchVehicleDto[];

  @ApiProperty({ type: [WorkshopSearchCustomerDto] })
  customers!: WorkshopSearchCustomerDto[];
}

export class WorkshopSearchDataDto extends WorkshopSearchHitsDto {
  @ApiProperty({
    type: () => WorkshopSearchHitsDto,
    required: false,
    description:
      'Only when nothing matched: up to five similar records ("Did you mean").',
  })
  suggestions?: WorkshopSearchHitsDto;
}

export class WorkshopSearchMetaDto {
  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  limit!: number;

  @ApiProperty()
  totalPages!: number;
}

export class WorkshopSearchResponseDto {
  @ApiProperty({ type: WorkshopSearchDataDto })
  data!: WorkshopSearchDataDto;

  @ApiProperty({ type: WorkshopSearchMetaDto })
  meta!: WorkshopSearchMetaDto;
}
