import { NotFoundException } from '@nestjs/common';

export function documentNotFound(): NotFoundException {
  return new NotFoundException({
    code: 'VEHICLE_DOCUMENT_NOT_FOUND',
    message: 'File not found. Reload the page.',
  });
}
