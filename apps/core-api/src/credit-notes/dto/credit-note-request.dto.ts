import { ApiProperty, OmitType } from '@nestjs/swagger';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import { CreateCreditNoteDto } from './credit-note.dto.js';

/** AUT-2952: position or amount plus reason; the credit date is set when accounting takes it over. */
export class CreateCreditNoteRequestDto extends OmitType(CreateCreditNoteDto, [
  'date',
  'billingError',
] as const) {}

export class RejectCreditNoteRequestDto {
  @ApiProperty({ minLength: 1, maxLength: 1000 })
  @TrimmedNonEmptyString(1000)
  reason!: string;
}
