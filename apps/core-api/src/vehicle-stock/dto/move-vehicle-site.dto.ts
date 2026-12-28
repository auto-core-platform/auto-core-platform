import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsUUID } from 'class-validator';

export class MoveVehicleSiteDto {
  @ApiProperty()
  @IsUUID()
  toSiteId!: string;

  @ApiProperty()
  @IsUUID()
  toLocationId!: string;

  @ApiProperty()
  @IsUUID()
  expectedLocationId!: string;

  @ApiPropertyOptional({
    description: 'Confirms that open draft sales move with the vehicle.',
  })
  @IsOptional()
  @IsBoolean()
  moveDraftSales?: boolean;
}
