import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { CreditLimitReasonField } from './workshop-credit-limit.dto.js';

export class AssignBoardDto {
  @ApiProperty({ description: 'Workshop order ID to assign' })
  @IsUUID()
  orderId!: string;

  @ApiProperty({
    description: 'Mechanic (employee) ID to assign, or null to unassign',
    type: String,
    nullable: true,
    required: false,
  })
  @IsOptional()
  @IsUUID()
  mechanicId?: string | null;

  @ApiProperty({
    description: 'Bay ID to assign, or null to unassign',
    type: String,
    nullable: true,
    required: false,
  })
  @IsOptional()
  @IsUUID()
  bayId?: string | null;

  @ApiProperty({
    description:
      'Confirms the handover of an order with started work. ALL: the new mechanic takes over everything and open labor time ends. OPEN_TASKS_ONLY: started tasks stay with the previous mechanic.',
    enum: ['ALL', 'OPEN_TASKS_ONLY'],
    required: false,
  })
  @IsOptional()
  @IsIn(['ALL', 'OPEN_TASKS_ONLY'])
  handover?: 'ALL' | 'OPEN_TASKS_ONLY';

  @ApiProperty({
    description:
      'Mechanic the caller saw on the order (null = none). If the order has another one now, the request fails with 409 and changes nothing. Omit to skip the check.',
    type: String,
    nullable: true,
    required: false,
  })
  @IsOptional()
  @IsUUID()
  expectedMechanicId?: string | null;

  @ApiProperty({
    description:
      'Bay the caller saw on the order (null = none). If the order has another one now, the request fails with 409 and changes nothing. Omit to skip the check.',
    type: String,
    nullable: true,
    required: false,
  })
  @IsOptional()
  @IsUUID()
  expectedBayId?: string | null;

  @CreditLimitReasonField()
  creditLimitReason?: string;
}
