import { ApiProperty } from '@nestjs/swagger';

export class IssuedCollectiveInvoiceDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'RE-2026-0042' })
  invoice_number!: string;

  @ApiProperty({ type: String, format: 'date' })
  date!: string;

  @ApiProperty({ type: String, format: 'date' })
  due_date!: string;

  @ApiProperty({ example: '376.80' })
  total_gross!: string;
}
