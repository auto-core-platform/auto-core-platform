import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class CopyFromSiteDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  sourceSiteId!: string;
}

export class CopyHolidaysFromSiteResponseDto {
  @ApiProperty()
  copied!: number;

  @ApiProperty()
  skipped!: number;
}
