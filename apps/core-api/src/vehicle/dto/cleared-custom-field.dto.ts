import { ApiProperty } from '@nestjs/swagger';

/** AUT-4284: a field a change of owner cleared, named so the message after saving can list it. */
export class ClearedCustomFieldDto {
  @ApiProperty()
  key!: string;

  @ApiProperty()
  label!: string;

  @ApiProperty({ type: String, nullable: true })
  label_en!: string | null;
}
