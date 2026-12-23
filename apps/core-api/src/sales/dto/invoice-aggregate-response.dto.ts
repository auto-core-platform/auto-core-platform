import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InvoiceStatus } from '@prisma/client';

export class InvoiceAggregateTotalsDto {
  @ApiProperty({ minimum: 0 })
  count!: number;

  @ApiProperty({ type: String, example: '105224.16' })
  total_gross!: string;

  @ApiProperty({
    type: String,
    example: '70.00',
    description: 'Open amount; drafts and cancelled invoices add none.',
  })
  outstanding_amount!: string;
}

export class InvoiceAggregateGroupDto extends InvoiceAggregateTotalsDto {
  @ApiProperty({ enum: InvoiceStatus, enumName: 'InvoiceStatus' })
  status!: InvoiceStatus;
}

export class InvoiceAggregateResponseDto extends InvoiceAggregateTotalsDto {
  @ApiProperty({ type: [InvoiceAggregateGroupDto] })
  groups!: InvoiceAggregateGroupDto[];

  @ApiPropertyOptional({
    description: 'Echo of the scope context digest (ADR-0038).',
  })
  scopeContextDigest?: string;
}
