import { ApiProperty } from '@nestjs/swagger';
import { WorkshopOrderStatus } from '@prisma/client';
import { IsUUID } from 'class-validator';

export class VehicleOpenOrdersQueryDto {
  @ApiProperty({ description: 'Vehicle picked in the intake.' })
  @IsUUID()
  vehicleId!: string;
}

export class VehicleOpenOrderDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ enum: WorkshopOrderStatus })
  status!: WorkshopOrderStatus;

  @ApiProperty()
  siteName!: string;

  @ApiProperty({ description: 'True for an order of the active site.' })
  activeSite!: boolean;
}

export class VehicleOpenOrdersResponseDto {
  @ApiProperty({ type: [VehicleOpenOrderDto] })
  orders!: VehicleOpenOrderDto[];
}
