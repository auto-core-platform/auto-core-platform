import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/public.decorator.js';
import {
  PublicSiteProfileDto,
  PublicSlotsQueryDto,
  PublicSlotsResponseDto,
} from './dto/public-online-booking.dto.js';
import {
  ONLINE_BOOKING_PUBLIC_IP_THROTTLER,
  ONLINE_BOOKING_SLOTS_LIMIT_PER_HOUR,
  ONLINE_BOOKING_THROTTLE_WINDOW_MS,
} from './online-booking.constants.js';
import { PublicOnlineBookingService } from './public-online-booking.service.js';

/**
 * Unauthenticated booking routes of one site (ADR-0041 §3). The slug in the path is the only input that names
 * a site; tenant and site are never taken from the request. Marked @Public so the session guard skips it.
 */
@ApiTags('public-online-booking')
@Controller('public/online-booking')
export class PublicOnlineBookingController {
  constructor(private readonly booking: PublicOnlineBookingService) {}

  @Public()
  @Get(':slug')
  @Throttle({
    [ONLINE_BOOKING_PUBLIC_IP_THROTTLER]: {
      limit: ONLINE_BOOKING_SLOTS_LIMIT_PER_HOUR,
      ttl: ONLINE_BOOKING_THROTTLE_WINDOW_MS,
    },
  })
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  @Header('Referrer-Policy', 'no-referrer')
  @ApiOperation({
    summary: 'Site profile and online-bookable appointment types',
    description:
      'Workshop name, address and bookable types. Unknown slug and disabled online booking answer 404.',
  })
  @ApiOkResponse({ type: PublicSiteProfileDto })
  @ApiNotFoundResponse({ description: 'Not available.' })
  @ApiTooManyRequestsResponse({ description: 'Too many requests.' })
  getProfile(@Param('slug') slug: string): Promise<PublicSiteProfileDto> {
    return this.booking.getProfile(slug);
  }

  @Public()
  @Get(':slug/slots')
  @Throttle({
    [ONLINE_BOOKING_PUBLIC_IP_THROTTLER]: {
      limit: ONLINE_BOOKING_SLOTS_LIMIT_PER_HOUR,
      ttl: ONLINE_BOOKING_THROTTLE_WINDOW_MS,
    },
  })
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  @ApiOperation({
    summary: 'Free start times of one appointment type',
    description:
      'Start and end times only. Window of at most 8 days. Unknown slug, disabled online booking and unknown type all answer 404.',
  })
  @ApiOkResponse({ type: PublicSlotsResponseDto })
  @ApiBadRequestResponse({ description: 'The window is invalid.' })
  @ApiNotFoundResponse({ description: 'Not available.' })
  @ApiTooManyRequestsResponse({ description: 'Too many requests.' })
  listSlots(
    @Param('slug') slug: string,
    @Query() query: PublicSlotsQueryDto,
  ): Promise<PublicSlotsResponseDto> {
    return this.booking.listSlots(slug, query);
  }
}
