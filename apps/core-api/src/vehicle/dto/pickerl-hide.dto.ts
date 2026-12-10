import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PickerlHideReason } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class HidePickerlVehicleDto {
  @ApiProperty({ enum: PickerlHideReason, enumName: 'PickerlHideReason' })
  @IsEnum(PickerlHideReason)
  reason!: PickerlHideReason;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** Why and by whom a vehicle is hidden from the Pickerl due list. */
export class PickerlHiddenDto {
  @ApiProperty({ enum: PickerlHideReason, enumName: 'PickerlHideReason' })
  reason!: PickerlHideReason;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  hidden_at!: string;

  @ApiProperty({ type: String, nullable: true })
  hidden_by!: string | null;
}
