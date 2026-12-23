import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

export class UndoIssuePartLineDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Bin the part goes back into. Only read, and then required, when the part was issued before the cutover (open order import): it has no booking to reverse. Any other issue goes back to the job tote.',
  })
  @IsOptional()
  @IsUUID()
  returnLocationId?: string;
}
