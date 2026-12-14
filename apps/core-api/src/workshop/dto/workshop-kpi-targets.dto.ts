import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

export class WorkshopKpiTargetsQueryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  siteId!: string;
}

export class WorkshopKpiTargetsResponseDto {
  @ApiProperty({ format: 'uuid' }) siteId!: string;
  @ApiProperty({ type: String, nullable: true, example: '85.00' })
  utilisationTargetPercent!: string | null;
  @ApiProperty({ type: String, nullable: true, example: '100.00' })
  productivityTargetPercent!: string | null;
}

/** A field left out stays as it is; `null` removes the target. Range is checked in the service (error code). */
export class UpdateWorkshopKpiTargetsDto {
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: 200,
  })
  @IsOptional()
  utilisationTargetPercent?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: 200,
  })
  @IsOptional()
  productivityTargetPercent?: number | null;
}
