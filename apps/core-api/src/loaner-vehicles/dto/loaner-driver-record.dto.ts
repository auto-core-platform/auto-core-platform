import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { LoanerDriverHoldReason } from '@prisma/client';
import {
  IsEnum,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class LoanerDriverRecordQueryDto {
  @ApiPropertyOptional({ maxLength: 20 })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  plate?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Only loans running at this moment.',
  })
  @IsOptional()
  @IsISO8601()
  at?: string;
}

export class SetLoanerDriverHoldDto {
  @ApiProperty({
    enum: LoanerDriverHoldReason,
    nullable: true,
    description: 'null removes the hold.',
  })
  @ValidateIf((_, value) => value !== null)
  @IsEnum(LoanerDriverHoldReason)
  reason!: LoanerDriverHoldReason | null;
}

export class LoanerDriverRecordDto {
  @ApiProperty() id!: string;
  @ApiProperty() bookingId!: string;
  @ApiProperty({ type: String, nullable: true }) companyName!: string | null;
  @ApiProperty({ type: String, nullable: true }) firstName!: string | null;
  @ApiProperty({ type: String, nullable: true }) lastName!: string | null;
  @ApiProperty({ type: String, nullable: true }) addressStreet!: string | null;
  @ApiProperty({ type: String, nullable: true }) addressZip!: string | null;
  @ApiProperty({ type: String, nullable: true }) addressCity!: string | null;
  @ApiProperty({ type: String, nullable: true }) addressCountry!: string | null;
  @ApiProperty({ type: String, nullable: true }) plate!: string | null;
  @ApiProperty() handedOverAt!: Date;
  @ApiProperty() returnedAt!: Date;
  @ApiProperty() retainUntil!: Date;
  @ApiProperty({ enum: LoanerDriverHoldReason, nullable: true })
  holdReason!: LoanerDriverHoldReason | null;
}

export class LoanerDriverRecordListDto {
  @ApiProperty({ type: [LoanerDriverRecordDto] })
  data!: LoanerDriverRecordDto[];
}
