import { ApiProperty } from '@nestjs/swagger';

/**
 * AUT-3641: what a mechanic may read about the vehicle of an own task. Technical data and
 * work only: no prices, invoices or contact data (product decision 2026-12-20).
 */
export class MechanicVehicleVisitDto {
  @ApiProperty()
  orderId!: string;

  @ApiProperty({
    description: 'Planned start, else the day the order was made.',
  })
  date!: Date;

  @ApiProperty({ type: Number, nullable: true })
  odometer!: number | null;

  @ApiProperty({
    type: [String],
    description: 'Titles of the finished tasks and their labor lines.',
  })
  work!: string[];
}

export class MechanicVehicleFileDto {
  @ApiProperty({ type: String, nullable: true })
  engineCode!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '2018-03-01' })
  firstRegistrationDate!: string | null;

  @ApiProperty({ type: String, nullable: true })
  fuelType!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  powerKw!: number | null;

  @ApiProperty({
    type: [MechanicVehicleVisitDto],
    description:
      'The last five finished visits at the own sites, newest first.',
  })
  visits!: MechanicVehicleVisitDto[];
}
