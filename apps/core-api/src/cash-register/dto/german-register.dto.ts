import { ApiProperty } from '@nestjs/swagger';

export class TseTaxReportUnitDto {
  @ApiProperty({ type: String, nullable: true })
  serialNumber!: string | null;

  @ApiProperty({ type: String, nullable: true })
  certificationId!: string | null;

  @ApiProperty({ format: 'date-time' })
  acquiredAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  endedAt!: string | null;
}

export class TseTaxReportRegisterDto {
  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  serialNumber!: string | null;

  @ApiProperty({ format: 'date-time' })
  acquiredAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  endedAt!: string | null;
}

/** Germany: the data for the notification to the tax office (§ 146a (4) AO). */
export class TseTaxReportDto {
  @ApiProperty()
  companyName!: string;

  @ApiProperty({ type: String, nullable: true })
  taxNumber!: string | null;

  @ApiProperty({ type: String, nullable: true })
  vatId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  companyAddress!: string | null;

  @ApiProperty()
  siteName!: string;

  @ApiProperty({ type: String, nullable: true })
  siteAddress!: string | null;

  @ApiProperty({ type: [TseTaxReportUnitDto] })
  units!: TseTaxReportUnitDto[];

  @ApiProperty({ type: [TseTaxReportRegisterDto] })
  registers!: TseTaxReportRegisterDto[];
}
