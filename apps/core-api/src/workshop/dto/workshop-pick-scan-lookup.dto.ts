import { ApiProperty } from '@nestjs/swagger';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';

export class WorkshopPickScanCodeQueryDto {
  @ApiProperty({ maxLength: 100 })
  @TrimmedNonEmptyString(100)
  code!: string;
}

export class WorkshopPickScanPartDto {
  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  brand!: string | null;
}

export class WorkshopPickScanCodeResponseDto {
  @ApiProperty({ type: () => WorkshopPickScanPartDto, nullable: true })
  part!: WorkshopPickScanPartDto | null;
}
