import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { normalizeVehicleIdentityValue } from './vehicle-identity.util.js';

export const VEHICLE_IDENTITY_PROVIDER = Symbol('VehicleIdentityProvider');

export interface VehicleIdentityProviderInput {
  vin: string;
  plate: string | null;
}

export interface VehicleIdentityProviderResult {
  make: string;
  model: string;
  year?: number;
  engine_code?: string;
  hsn?: string;
  tsn?: string;
  fuel_type?: string;
  power_kw?: number;
  identity_keys?: Prisma.InputJsonObject;
}

export interface VehicleIdentityProvider {
  /** False when no real provider can answer; the web app then hides its buttons. */
  isAvailable(): boolean;
  resolve(
    input: VehicleIdentityProviderInput,
  ): Promise<VehicleIdentityProviderResult>;
}

@Injectable()
export class SandboxVehicleIdentityProvider implements VehicleIdentityProvider {
  /** Sandbox data is made up: it must be switched on explicitly and is never offered in production. */
  isAvailable(): boolean {
    return (
      process.env.VEHICLE_IDENTITY_SANDBOX_ENABLED === 'true' &&
      process.env.NODE_ENV !== 'production'
    );
  }

  resolve(
    input: VehicleIdentityProviderInput,
  ): Promise<VehicleIdentityProviderResult> {
    const normalizedVin = normalizeVehicleIdentityValue(input.vin);

    if (normalizedVin.startsWith('FAIL')) {
      return Promise.reject(new Error('Sandbox identity resolution failed'));
    }

    return Promise.resolve({
      make: normalizedVin.startsWith('VF') ? 'Peugeot' : 'Volkswagen',
      model: 'Sandbox Model',
      year: 2024,
      identity_keys: { vin: normalizedVin },
    });
  }
}
