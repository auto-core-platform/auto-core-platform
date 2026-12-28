import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  PlannerCustomerDto,
  PlannerVehicleDto,
} from './workshop-planner.dto.js';

export class IntakeDayOrderDto {
  @ApiProperty()
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ description: 'When the car was accepted (AUT-3923).' })
  acceptedAt!: string;

  @ApiPropertyOptional({ type: PlannerCustomerDto, nullable: true })
  customer!: PlannerCustomerDto | null;

  @ApiProperty({ type: PlannerVehicleDto })
  vehicle!: PlannerVehicleDto;

  @ApiPropertyOptional({ type: String })
  reportedIssue?: string;

  @ApiProperty({
    description: 'The check-in can still be done and is not completed.',
  })
  checkInOpen!: boolean;

  @ApiProperty({ description: 'A loaner car is booked for the order.' })
  loanerCar!: boolean;
}

export class IntakeDayResponseDto {
  @ApiProperty()
  timezone!: string;

  @ApiProperty({ type: [IntakeDayOrderDto] })
  orders!: IntakeDayOrderDto[];
}
