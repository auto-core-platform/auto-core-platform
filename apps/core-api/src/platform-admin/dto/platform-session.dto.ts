import { ApiProperty } from '@nestjs/swagger';

/** Platform-level session of a super admin; independent of any tenant membership. */
export class PlatformSessionResponseDto {
  @ApiProperty()
  userId!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty({ example: 'SUPER_ADMIN' })
  platformRole!: string;
}
