import { AgentProposalStatus } from '@prisma/client';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsUUID,
  IsString,
  MaxLength,
} from 'class-validator';

export class SubmitMechanicFindingDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Idempotency key. A duplicate submit with the same command_id returns the original proposal.',
  })
  @IsOptional()
  @IsUUID()
  command_id?: string;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'Workshop media ids uploaded by this mechanic for the task. Omitted: all authorized task media are attached. Empty list: no media. Foreign or closed-task media is rejected.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  media_ids?: string[];

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Accepted voice-note draft id. When set, the draft must already be ACCEPTED for this task and mechanic.',
  })
  @IsOptional()
  @IsUUID()
  voice_note_draft_id?: string;

  @ApiPropertyOptional({
    description:
      'Optional short label for the advisor queue. Finding text comes from saved mechanic notes.',
    maxLength: 120,
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  summary?: string;

  @ApiPropertyOptional({
    description:
      'AUT-3197: the mechanic marks this finding as a safety defect. The order shows it until the office records that the customer was informed.',
  })
  @IsOptional()
  @IsBoolean()
  safety_defect?: boolean;
}

export class SubmitMechanicFindingResponseDto {
  @ApiProperty({ format: 'uuid' })
  proposalId!: string;

  @ApiProperty({ format: 'uuid' })
  traceId!: string;

  @ApiProperty({ example: 'workshop_order.mechanic_finding' })
  actionType!: string;

  @ApiProperty({ enum: AgentProposalStatus })
  status!: AgentProposalStatus;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}
