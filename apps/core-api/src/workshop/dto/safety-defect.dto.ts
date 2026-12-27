import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

/** AUT-3197: the answer to "Kunde informiert?". */
export class SafetyDefectAnswerDto {
  @ApiProperty()
  @IsBoolean()
  customerInformed!: boolean;

  @ApiPropertyOptional({
    maxLength: 120,
    description: 'Person who was informed; required when customerInformed.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  informedName?: string;
}

export class WorkshopSafetyDefectDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  workshop_task_id!: string;

  @ApiProperty()
  finding_text!: string;

  @ApiProperty({
    type: Boolean,
    nullable: true,
    description: 'Latest answer; null = never answered.',
  })
  customer_informed!: boolean | null;

  @ApiProperty({ format: 'date-time' })
  created_at!: string;
}
