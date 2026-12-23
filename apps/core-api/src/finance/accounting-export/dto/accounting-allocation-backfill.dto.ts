import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsUUID,
  Matches,
  ValidateNested,
} from 'class-validator';
import { ACCOUNT_NUMBER_PATTERN } from '../../revenue-group.rules.js';

export class AccountingAllocationBackfillLineDto {
  @ApiProperty()
  @IsUUID()
  itemId!: string;

  @ApiProperty({ example: '8400' })
  @Matches(ACCOUNT_NUMBER_PATTERN)
  revenueAccount!: string;
}

export class AccountingAllocationBackfillDto {
  @ApiProperty({ type: [AccountingAllocationBackfillLineDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @ArrayUnique((line: AccountingAllocationBackfillLineDto) => line.itemId)
  @ValidateNested({ each: true })
  @Type(() => AccountingAllocationBackfillLineDto)
  lines!: AccountingAllocationBackfillLineDto[];
}

export class MissingAllocationLineDto {
  @ApiProperty()
  itemId!: string;

  @ApiProperty({ description: '1-based position on the invoice.' })
  lineNumber!: number;

  @ApiProperty()
  description!: string;

  @ApiProperty({ example: '20.00' })
  taxRate!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Revenue account the current export profile maps this line to.',
  })
  suggestedRevenueAccount!: string | null;
}

export class MissingAllocationsDto {
  @ApiProperty({
    description:
      'False while the export profile has no default debtor account, which every allocation needs.',
  })
  debtorAccountConfigured!: boolean;

  @ApiProperty({ type: [MissingAllocationLineDto] })
  lines!: MissingAllocationLineDto[];
}
