import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { CostBearer } from '@prisma/client';

export class PayerProposalDto {
  @ApiProperty()
  task_id!: string;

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
  @ApiProperty({
    type: () => [PayerProposalDto],
    description:
      'Per task, who its warranty and goodwill lines are proposed to be billed to.',
  })
  task_proposals!: PayerProposalDto[];

  @ApiProperty({ type: () => [TaskPayerDto] })
  task_payers!: TaskPayerDto[];

  @ApiProperty({
    type: () => [PossiblePayerDto],
    description: 'Customers marked as possible payers, offered first.',
  })
  possible_payers!: PossiblePayerDto[];
}

export class PayerAvailabilityQueryDto {
  @ApiProperty({ enum: ['WARRANTY', 'GOODWILL'] })
  @IsIn(['WARRANTY', 'GOODWILL'])
  cost_bearer!: 'WARRANTY' | 'GOODWILL';

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  vehicle_id?: string;
}

export class PayerAvailabilityDto {
  @ApiProperty({ enum: ['OK', 'MISSING', 'AMBIGUOUS'] })
  status!: 'OK' | 'MISSING' | 'AMBIGUOUS';
}
