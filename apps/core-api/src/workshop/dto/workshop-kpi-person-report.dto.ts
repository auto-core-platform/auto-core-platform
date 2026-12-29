import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, ValidateIf } from 'class-validator';

export const PERSON_REPORT_BASES = [
  'WORKS_AGREEMENT',
  'NO_WORKS_COUNCIL_CONSENT',
] as const;
export type PersonReportBasis = (typeof PERSON_REPORT_BASES)[number];

export class UpdateWorkshopKpiPersonReportDto {
  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional({
    enum: PERSON_REPORT_BASES,
    description: 'Required to turn the evaluation on.',
  })
  @ValidateIf((dto: UpdateWorkshopKpiPersonReportDto) => dto.enabled === true)
  @IsIn(PERSON_REPORT_BASES)
  basis?: PersonReportBasis;
}

export class WorkshopKpiPersonReportResponseDto {
  @ApiProperty() enabled!: boolean;
  @ApiProperty({ type: String, enum: PERSON_REPORT_BASES, nullable: true })
  basis!: PersonReportBasis | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  enabled_at!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Name (or e-mail) of the user who turned it on.',
  })
  enabled_by_name!: string | null;
  @ApiProperty({
    enum: ['AT', 'DE'],
    isArray: true,
    description: 'Countries of the active legal entities: which hint applies.',
  })
  countries!: Array<'AT' | 'DE'>;
}
