import { CostBearer, WorkshopTaskStatus } from '@prisma/client';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';

export class UpdateWorkshopTaskDto {
  @IsString()
  @IsOptional()
  title?: string;

  @IsEnum(WorkshopTaskStatus)
  @IsOptional()
  status?: WorkshopTaskStatus;

  @IsString()
  @IsOptional()
  mechanicNotes?: string;

  @ApiPropertyOptional({
    enum: CostBearer,
    description:
      'Cost bearer of the task lines (AUT-640). Anything but CUSTOMER needs split invoicing.',
  })
  @IsEnum(CostBearer)
  @IsOptional()
  costBearer?: CostBearer;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    type: String,
    description: 'Warranty claim of the order this task belongs to.',
  })
  @IsUUID()
  @IsOptional()
  warrantyClaimId?: string | null;
}
