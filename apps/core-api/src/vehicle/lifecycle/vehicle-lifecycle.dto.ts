import { ApiProperty } from '@nestjs/swagger';
import { VehicleDecommissionReason } from '@prisma/client';
import { IsIn } from 'class-validator';
import {
  VEHICLE_DELETE_BLOCKERS,
  type VehicleDeleteBlocker,
} from './vehicle-delete-blockers.js';

const REASONS = Object.values(VehicleDecommissionReason);

export class DecommissionVehicleDto {
  @ApiProperty({ enum: REASONS })
  @IsIn(REASONS)
  reason!: VehicleDecommissionReason;
}

export class VehicleLifecycleStateDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decommissioned_at!: Date | null;

  @ApiProperty({ enum: REASONS, nullable: true })
  decommission_reason!: VehicleDecommissionReason | null;
}

export class VehicleDeletionCheckDto {
  @ApiProperty({
    enum: VEHICLE_DELETE_BLOCKERS,
    nullable: true,
    description: 'Error code of what blocks deletion, null when deletable.',
  })
  blocker!: VehicleDeleteBlocker | null;
}
