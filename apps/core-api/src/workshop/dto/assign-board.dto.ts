import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';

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
}
