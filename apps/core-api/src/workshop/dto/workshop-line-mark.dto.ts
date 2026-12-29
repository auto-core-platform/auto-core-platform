import { IsBoolean, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class SetWorkshopLineFreeOfChargeDto {
  @ApiProperty({
    description:
      'true gives the line away: price 0, no discount. false takes the mark off; a price of 0 then counts as missing.',
  })
  @IsBoolean()
  freeOfCharge!: boolean;
}

export class ConfirmWorkshopLineFitmentDto {
  @ApiProperty({
    description: 'Part number the user saw; refused when it changed meanwhile.',
  })
  @IsString()
  @MaxLength(200)
  itemNo!: string;
}
