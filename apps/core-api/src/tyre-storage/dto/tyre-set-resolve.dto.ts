import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class TyreSetResolveQueryDto {
  @ApiProperty({
    description:
      'Label URL (any origin), tyre set UUID, set number (TS-000036 or 36) or 8-character code',
    maxLength: 2048,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  code!: string;
}

export class TyreSetResolveResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  siteId!: string;

  @ApiProperty()
  siteName!: string;
}
