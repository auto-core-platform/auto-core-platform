import { ApiProperty, OmitType } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { CreateCreditNoteDto } from './credit-note.dto.js';

/** AUT-2952: position or amount plus reason; the credit date is set when accounting takes it over. */
export class CreateCreditNoteRequestDto extends OmitType(CreateCreditNoteDto, [
  'date',
] as const) {}

export class RejectCreditNoteRequestDto {
  @ApiProperty({ minLength: 1, maxLength: 1000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}
