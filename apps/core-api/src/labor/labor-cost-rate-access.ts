import { Injectable } from '@nestjs/common';
import { forbiddenPermission } from '../permissions/forbidden-permission.js';
import { VehicleCostVisibility } from '../vehicle-stock/vehicle-cost-visibility.js';

/** AUT-4413: only a caller who may see costs may set an internal cost rate. */
@Injectable()
export class LaborCostRateAccess {
  constructor(private readonly costVisibility: VehicleCostVisibility) {}

  async assertMayWrite(rate: number | null | undefined): Promise<void> {
    if (rate !== undefined && !(await this.costVisibility.canRead())) {
      throw forbiddenPermission();
    }
  }
}
