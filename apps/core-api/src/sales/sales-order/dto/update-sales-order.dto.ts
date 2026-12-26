import { ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { SalesOrderStatus } from '@prisma/client';
import {
  CreateSalesOrderDto,
  CreateSalesOrderItemDto,
} from './create-sales-order.dto.js';

export class UpdateSalesOrderItemDto extends CreateSalesOrderItemDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Id of an existing line of this order. Lines without id are inserted; stored lines missing from the request are deleted.',
  })
  @IsUUID()
  @IsOptional()
  id?: string;
}

export class UpdateSalesOrderDto extends PartialType(
  OmitType(CreateSalesOrderDto, ['items'] as const),
) {
  @ApiPropertyOptional({ type: [UpdateSalesOrderItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateSalesOrderItemDto)
  @IsOptional()
  items?: UpdateSalesOrderItemDto[];

  @ApiPropertyOptional({
    maxLength: 500,
    description:
      'AUT-4520: reason to confirm or hand over above the credit limit of the customer; it is logged.',
  })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  creditLimitReason?: string;

  @ApiPropertyOptional({ enum: SalesOrderStatus, enumName: 'SalesOrderStatus' })
  @IsEnum(SalesOrderStatus)
  @IsOptional()
  status?: SalesOrderStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsUUID()
  @IsOptional()
  siteId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsUUID()
  @IsOptional()
  expectedSiteId?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'updatedAt of the order as the client loaded it. A save based on an older version is rejected with 409 SALES_ORDER_STALE.',
  })
  @IsISO8601()
  @IsOptional()
  expectedUpdatedAt?: string;
}
