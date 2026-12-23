import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CustomerConsentChannel, CustomerConsentPurpose } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class ConsentTextDto {
  @ApiProperty({ enum: CustomerConsentPurpose })
  purpose!: CustomerConsentPurpose;

  @ApiProperty({ enum: CustomerConsentChannel })
  channel!: CustomerConsentChannel;

  @ApiProperty()
  text!: string;
}

export class ConsentTextsResponseDto {
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Null when no privacy declaration is published.',
  })
  templateVersionId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  textVersion!: string | null;

  @ApiProperty({ type: [ConsentTextDto] })
  texts!: ConsentTextDto[];
}

export class ConsentGrantPairDto {
  @ApiProperty({ enum: CustomerConsentPurpose })
  @IsEnum(CustomerConsentPurpose)
  purpose!: CustomerConsentPurpose;

  @ApiProperty({ enum: CustomerConsentChannel })
  @IsEnum(CustomerConsentChannel)
  channel!: CustomerConsentChannel;
}

export class RecordConsentGrantsDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  controller_legal_entity_id?: string;

  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(2147483647)
  expected_revision!: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  idempotency_key!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  template_version_id!: string;

  @ApiProperty({ type: [ConsentGrantPairDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ConsentGrantPairDto)
  grants!: ConsentGrantPairDto[];
}

export class RecordConsentGrantsResponseDto {
  @ApiProperty()
  revision!: number;

  @ApiProperty()
  recorded!: number;
}
