import { ApiProperty } from '@nestjs/swagger';

/** One time the user can pick when the time of an operation is ambiguous. */
export class LaborTimeCandidateDto {
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Fitment of this time; null = the general operation time',
  })
  fitmentId!: string | null;

  @ApiProperty() standardAw!: number;
  @ApiProperty() standardHours!: number;
  @ApiProperty({ type: String, nullable: true }) make!: string | null;
  @ApiProperty({ type: String, nullable: true }) model!: string | null;
  @ApiProperty({ type: Number, nullable: true }) yearFrom!: number | null;
  @ApiProperty({ type: Number, nullable: true }) yearTo!: number | null;
  @ApiProperty({ type: String, nullable: true }) engineCode!: string | null;
}
