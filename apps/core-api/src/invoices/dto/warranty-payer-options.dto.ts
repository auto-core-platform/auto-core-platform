import { ApiProperty } from '@nestjs/swagger';
import { CostBearer } from '@prisma/client';

export class PayerProposalDto {
  @ApiProperty({ enum: CostBearer, enumName: 'CostBearer' })
  cost_bearer!: CostBearer;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null when no payer is found.',
  })
  payer_customer_id!: string | null;

  @ApiProperty({ type: String, nullable: true })
  payer_name!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['VEHICLE_WARRANTY', 'SETTING'],
  })
  source!: 'VEHICLE_WARRANTY' | 'SETTING' | null;
}

export class TaskPayerDto {
  @ApiProperty()
  task_id!: string;

  @ApiProperty()
  payer_customer_id!: string;

  @ApiProperty()
  payer_name!: string;
}

export class PossiblePayerDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class WarrantyPayerOptionsDto {
  @ApiProperty({ type: () => [PayerProposalDto] })
  proposals!: PayerProposalDto[];

  @ApiProperty({
    type: () => [PayerProposalDto],
    description:
      'Proposals for recall tasks: the settings, not the vehicle warranty.',
  })
  recall_proposals!: PayerProposalDto[];

  @ApiProperty({ type: () => [TaskPayerDto] })
  task_payers!: TaskPayerDto[];

  @ApiProperty({
    type: () => [PossiblePayerDto],
    description: 'Customers marked as possible payers, offered first.',
  })
  possible_payers!: PossiblePayerDto[];
}
