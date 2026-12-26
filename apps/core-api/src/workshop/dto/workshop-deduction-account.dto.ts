import { ApiProperty } from '@nestjs/swagger';

export class WorkshopDeductionAccountDto {
  @ApiProperty({ type: 'integer' })
  id!: number;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  accountNumber!: string;
}
