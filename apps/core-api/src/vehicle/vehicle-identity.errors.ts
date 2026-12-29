import { ServiceUnavailableException } from '@nestjs/common';

export function vehicleIdentityProviderUnavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'VEHICLE_IDENTITY_PROVIDER_UNAVAILABLE',
    message: 'VEHICLE_IDENTITY_PROVIDER_UNAVAILABLE',
  });
}
