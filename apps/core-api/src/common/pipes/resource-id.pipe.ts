import {
  BadRequestException,
  Injectable,
  NotFoundException,
  type ArgumentMetadata,
  type PipeTransform,
} from '@nestjs/common';
import { isUUID } from 'class-validator';

const RESOURCE_NOT_FOUND_CODE = 'RESOURCE_NOT_FOUND';

/**
 * AUT-2621: one id pipe for every UUID path parameter. A malformed id in the path can match no record, so it answers
 * 404 `RESOURCE_NOT_FOUND` like an unknown id does, and never echoes the input. Query and body values stay 400.
 */
@Injectable()
export class ResourceIdPipe implements PipeTransform<unknown, string> {
  transform(value: unknown, metadata: ArgumentMetadata): string {
    if (typeof value === 'string' && isUUID(value)) {
      return value;
    }
    if (metadata.type === 'param') {
      throw new NotFoundException({
        statusCode: 404,
        message: 'The requested record was not found.',
        error: 'Not Found',
        code: RESOURCE_NOT_FOUND_CODE,
      });
    }
    throw new BadRequestException({
      statusCode: 400,
      message: 'A valid id is required.',
      error: 'Bad Request',
    });
  }
}
