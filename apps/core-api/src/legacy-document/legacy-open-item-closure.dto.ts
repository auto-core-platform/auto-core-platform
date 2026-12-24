import { ApiProperty } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CloseLegacyOpenItemsDto {
  @ApiProperty({ maxLength: 64 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  legal_entity_id!: string;

  @ApiProperty({
    minimum: 0,
    maximum: 1_000_000,
    description: 'Open items shown in the confirmation',
  })
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  expected_count!: number;

  @ApiProperty({
    maxLength: 20,
    description: 'Sum shown in the confirmation, two decimals',
  })
  @IsString()
  @MaxLength(20)
  @Matches(/^-?\d+\.\d{2}$/)
  expected_remaining_amount!: string;

  @ApiProperty({
    maxLength: 10,
    description: 'Snapshot day shown in the confirmation',
  })
  @IsString()
  @MaxLength(10)
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  expected_as_of!: string;
}

export class LegacyOpenItemClosureCandidateDto {
  @ApiProperty() legal_entity_id!: string;
  @ApiProperty() legal_entity_name!: string;
  @ApiProperty() count!: number;
  @ApiProperty() remaining_amount!: string;
  @ApiProperty() as_of!: string;
}

export class LegacyOpenItemClosurePreviewDto {
  @ApiProperty({ type: [LegacyOpenItemClosureCandidateDto] })
  legal_entities!: LegacyOpenItemClosureCandidateDto[];
}
