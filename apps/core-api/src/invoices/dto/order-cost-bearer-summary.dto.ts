import { ApiProperty } from '@nestjs/swagger';
import { CostBearer } from '@prisma/client';

export class OrderCostBearerGroupDto {
  @ApiProperty({ enum: CostBearer, enumName: 'CostBearer' })
  cost_bearer!: CostBearer;

  @ApiProperty({
    type: String,
    example: '100.00',
    description:
      'Sum of the invoices of this cost bearer that are not cancelled, else what its draft would be now.',
  })
  total_net!: string;

  @ApiProperty({ type: String, example: '20.00' })
  total_tax!: string;

  @ApiProperty({ type: String, example: '120.00' })
  total_gross!: string;

  @ApiProperty({ description: 'No payer is configured for a draft yet.' })
  payer_missing!: boolean;

  @ApiProperty({
    type: [String],
    description: 'Who is billed for this cost bearer, as far as known.',
  })
  payer_names!: string[];
}

export class OrderCostBearerSummaryDto {
  @ApiProperty()
  split_invoicing!: boolean;

  @ApiProperty({ type: () => [OrderCostBearerGroupDto] })
  groups!: OrderCostBearerGroupDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Net value of internal work: no invoice.',
  })
  internal_net!: string | null;

  @ApiProperty({
    description:
      'AUT-4656: warranty lines not yet on an issued invoice that are in no warranty claim.',
  })
  warranty_lines_without_claim!: number;

  @ApiProperty({
    type: [String],
    description:
      'AUT-4590: recall tasks whose cost bearer has no payer set up.',
  })
  recall_tasks_without_payer!: string[];
}
