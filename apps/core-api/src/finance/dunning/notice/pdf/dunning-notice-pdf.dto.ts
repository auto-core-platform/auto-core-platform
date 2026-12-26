import { ApiProperty } from '@nestjs/swagger';

export class DunningNoticePdfDto {
  @ApiProperty() noticeId!: string;
  @ApiProperty({ enum: ['PENDING', 'READY'] }) status!: 'PENDING' | 'READY';
  @ApiProperty({ nullable: true, type: String }) sha256!: string | null;
  @ApiProperty({ nullable: true, type: String }) generatedAt!: string | null;
}
