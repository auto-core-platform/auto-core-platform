import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsOptional, ValidateNested } from 'class-validator';
import { SafetyDefectAnswerDto } from './safety-defect.dto.js';

export class HandOverVehicleDto {
  @ApiPropertyOptional({
    type: () => SafetyDefectAnswerDto,
    description:
      'AUT-3197: answer to "Kunde informiert?", required for an order with open safety defects.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => SafetyDefectAnswerDto)
  safetyDefectAnswer?: SafetyDefectAnswerDto;
}

/** Result of recording the vehicle handover of a completed order (AUT-2650). */
export class WorkshopOrderHandoverDto {
  @ApiProperty()
  orderId!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  vehicleHandedOverAt!: string;

  @ApiProperty({ type: String, nullable: true })
  vehicleHandedOverBy!: string | null;
}
