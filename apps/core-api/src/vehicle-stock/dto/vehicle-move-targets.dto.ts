import { ApiProperty } from '@nestjs/swagger';

export class VehicleMoveTargetLotDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class VehicleMoveTargetSiteDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: [VehicleMoveTargetLotDto] })
  lots!: VehicleMoveTargetLotDto[];
}

export class VehicleMoveTargetsDto {
  @ApiProperty({ type: [VehicleMoveTargetSiteDto] })
  sites!: VehicleMoveTargetSiteDto[];
}
