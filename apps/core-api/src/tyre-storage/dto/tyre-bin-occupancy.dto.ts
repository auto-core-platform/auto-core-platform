import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class TyreBinOccupancyQueryDto {
  @ApiProperty({ format: 'uuid', description: 'Rack (storage location)' })
  @IsUUID()
  locationId!: string;

  @ApiProperty({ required: false, maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  binLabel?: string;

  @ApiProperty({
    required: false,
    format: 'uuid',
    description:
      'Set that is being moved or re-stored; never counts as occupant',
  })
  @IsOptional()
  @IsUUID()
  excludeSetId?: string;

  @ApiProperty({
    required: false,
    format: 'uuid',
    description:
      'Set that is being moved (Umlagern): no occupant, and its own bin is never suggested',
  })
  @IsOptional()
  @IsUUID()
  movingSetId?: string;
}

export class TyreBinOccupantDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'TS-000004' })
  number!: string;

  @ApiProperty({
    required: false,
    description: 'Only with customer.read; the key is absent otherwise',
  })
  customerName?: string;
}

export class TyreBinOccupancyResponseDto {
  @ApiProperty({
    type: [TyreBinOccupantDto],
    description: 'Sets with status IN_STORAGE in the same bin of the rack',
  })
  occupants!: TyreBinOccupantDto[];

  @ApiProperty({ description: 'Next free numbered bin of the rack' })
  suggestedBinLabel!: string;
}
