import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { CashBusinessCase } from '@prisma/client';

/** 0.00 or more, at most two decimals. */
const AMOUNT = /^\d{1,7}(\.\d{1,2})?$/;
const SIGNED_AMOUNT = /^-?\d{1,7}(\.\d{1,2})?$/;

export class CloseCashDayDto {
  @ApiProperty()
  @IsUUID('4')
  idempotencyKey!: string;

  @ApiProperty({ description: 'The cash the count was made against.' })
  @Matches(SIGNED_AMOUNT)
  expected!: string;

  @ApiProperty({ description: 'The counted cash.' })
  @Matches(AMOUNT)
  counted!: string;

  @ApiPropertyOptional({ description: 'Required when the count differs.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;

  @ApiPropertyOptional({
    description: 'Daily total of the card terminal; required with card money.',
  })
  @IsOptional()
  @Matches(SIGNED_AMOUNT)
  terminalTotal?: string;

  @ApiPropertyOptional({ description: 'Required when the terminal differs.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  terminalNote?: string;
}

export class ExplainTerminalDifferenceDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(200)
  note!: string;
}

export class CorrectPaymentMethodDto {
  @ApiProperty()
  @IsUUID('4')
  idempotencyKey!: string;

  @ApiProperty({ enum: ['CASH', 'CARD'] })
  @Matches(/^(CASH|CARD)$/)
  kind!: 'CASH' | 'CARD';

  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  @MaxLength(200)
  reason!: string;

  @ApiPropertyOptional({ description: 'Cash of EUR 10,000 or more.' })
  @IsOptional()
  @IsBoolean()
  amlConfirmed?: boolean;
}

export class ClosingBusinessCaseDto {
  @ApiProperty({ enum: Object.values(CashBusinessCase) })
  businessCase!: CashBusinessCase;

  @ApiProperty()
  amount!: string;
}

export class ClosingUserTotalDto {
  @ApiProperty()
  userId!: string;

  @ApiProperty({ type: String, nullable: true })
  name!: string | null;

  @ApiProperty()
  cash!: string;

  @ApiProperty()
  card!: string;
}

export class ClosingTotalsDto {
  @ApiProperty()
  cash!: string;

  @ApiProperty()
  card!: string;

  @ApiProperty({ type: [ClosingBusinessCaseDto] })
  businessCases!: ClosingBusinessCaseDto[];

  @ApiProperty({ type: [ClosingUserTotalDto] })
  users!: ClosingUserTotalDto[];

  @ApiProperty()
  unsignedCount!: number;

  @ApiProperty()
  movementCount!: number;

  @ApiProperty()
  cancelledCount!: number;
}

export class OpenPaymentDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  number!: number;

  @ApiProperty({ description: 'Started by the signed-in person.' })
  own!: boolean;

  @ApiProperty({ type: String, nullable: true })
  userName!: string | null;

  @ApiProperty({
    description: 'Money is taken, the signature is still waiting.',
  })
  waiting!: boolean;
}

export class CashReportDto {
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  periodStart!: string | null;

  @ApiProperty()
  openingCash!: string;

  @ApiProperty()
  expectedCash!: string;

  @ApiProperty({ description: 'What the card terminal should show.' })
  terminalExpected!: string;

  @ApiProperty({ type: ClosingTotalsDto })
  totals!: ClosingTotalsDto;

  @ApiProperty({ type: [OpenPaymentDto] })
  openPayments!: OpenPaymentDto[];

  @ApiProperty({ type: String, nullable: true })
  countingBy!: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'date' })
  openDayBefore!: string | null;

  @ApiProperty()
  differenceLimit!: number;

  @ApiProperty({ description: 'No second person is needed for this one.' })
  decidesAlone!: boolean;
}

export class CashClosingDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  number!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  periodStart!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  periodEnd!: string;

  @ApiProperty()
  openingCash!: string;

  @ApiProperty()
  expectedCash!: string;

  @ApiProperty()
  countedCash!: string;

  @ApiProperty()
  difference!: string;

  @ApiProperty({ type: String, nullable: true })
  differenceNote!: string | null;

  @ApiProperty({ type: ClosingTotalsDto })
  totals!: ClosingTotalsDto;

  @ApiProperty({ type: String, nullable: true })
  userName!: string | null;

  @ApiProperty({ enum: ['NOT_NEEDED', 'OPEN', 'CONFIRMED'] })
  secondPerson!: 'NOT_NEEDED' | 'OPEN' | 'CONFIRMED';

  @ApiProperty({ type: String, nullable: true })
  confirmedByName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  approvalId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  terminalTotal!: string | null;

  @ApiProperty({ type: String, nullable: true })
  terminalDifference!: string | null;

  @ApiProperty({ type: String, nullable: true })
  terminalNote!: string | null;

  @ApiProperty({ description: 'A terminal difference nobody explained yet.' })
  terminalOpen!: boolean;

  @ApiProperty({ type: String, nullable: true })
  terminalResolutionNote!: string | null;
}

export class CashClosingListDto {
  @ApiProperty({ type: [CashClosingDto], description: 'Newest first.' })
  data!: CashClosingDto[];

  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;
}

export class CashClosingListQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  cursor?: string;
}
