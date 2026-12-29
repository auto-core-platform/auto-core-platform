import { ApiProperty } from '@nestjs/swagger';

/**
 * AUT-3936: what a mechanic may read of the completed check-in of an own task: the state of the
 * vehicle. No signature, approval limit or customer data.
 */
export class MechanicCheckInDamageDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'BONNET' })
  zoneId!: string;

  @ApiProperty({ example: 'SCRATCH' })
  type!: string;

  @ApiProperty()
  note!: string;

  @ApiProperty({
    type: [String],
    description: 'Short-lived signed read URLs of the damage photos.',
  })
  photoUrls!: string[];
}

export class MechanicCheckInDto {
  @ApiProperty({ type: [String] })
  warningLights!: string[];

  @ApiProperty()
  keyCount!: number;

  @ApiProperty({ type: Number, nullable: true })
  odometer!: number | null;

  @ApiProperty({ type: [MechanicCheckInDamageDto] })
  damages!: MechanicCheckInDamageDto[];
}

export class MechanicCheckInResponseDto {
  @ApiProperty({
    type: MechanicCheckInDto,
    nullable: true,
    description: 'Null until the check-in is completed.',
  })
  checkIn!: MechanicCheckInDto | null;
}
