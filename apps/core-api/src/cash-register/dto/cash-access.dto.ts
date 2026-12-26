import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsNumber,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

const MAX_CASH_AMOUNT = 1_000_000;

export class CashRegisterUserDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, nullable: true })
  name!: string | null;
}

export class CashRegisterUsersDto {
  @ApiProperty({
    type: [String],
    description: 'Empty: every user of the site with the right role.',
  })
  userIds!: string[];

  @ApiProperty({
    type: [CashRegisterUserDto],
    description: 'Users of the site whose role may use a register.',
  })
  candidates!: CashRegisterUserDto[];

  @ApiProperty({
    type: [CashRegisterUserDto],
    description:
      'Listed users who may no longer use a register. They stay on the list until removed.',
  })
  ineligible!: CashRegisterUserDto[];
}

export class SetCashRegisterUsersDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  userIds!: string[];
}

export class CashExpenseDto {
  @ApiProperty({ description: 'Small expense or other money in, in EUR.' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_CASH_AMOUNT)
  amount!: number;
}

export class CashClosingDifferenceDto {
  @ApiProperty({ description: 'Counted minus expected cash, in EUR.' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(-MAX_CASH_AMOUNT)
  @Max(MAX_CASH_AMOUNT)
  difference!: number;
}

export class CashCorrectionDto {
  @ApiProperty({ description: 'The movement to correct.' })
  @IsUUID('4')
  movementId!: string;
}

export class CashClearanceDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Null: allowed now. Otherwise the request that another allowed person has to confirm.',
  })
  approvalId!: string | null;
}

export class CashApprovalListQueryDto {
  @ApiPropertyOptional({
    description: 'nextCursor of the previous page: the older requests.',
  })
  @IsOptional()
  @IsUUID('4')
  cursor?: string;
}

export class CashApprovalDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['EXPENSE', 'CLOSING'] })
  action!: 'EXPENSE' | 'CLOSING';

  @ApiProperty()
  amount!: number;

  @ApiProperty({ type: String, nullable: true })
  requestedByName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  confirmedByName!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  confirmedAt!: string | null;
}

export class CashApprovalPageDto {
  @ApiProperty({ type: [CashApprovalDto], description: 'Newest first.' })
  data!: CashApprovalDto[];

  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;
}
