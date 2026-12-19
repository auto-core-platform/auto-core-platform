import {
  applyDecorators,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiGoneResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/public.decorator.js';
import {
  AltchaChallengeResponseDto,
  BookingHoldResponseDto,
  SubmitBookingRequestDto,
  SubmitBookingRequestResponseDto,
  VerifyBookingRequestDto,
} from './dto/online-booking-public.dto.js';
import { ONLINE_BOOKING_PUBLIC_IP_THROTTLER } from './online-booking.constants.js';
import { OnlineBookingRequestService } from './online-booking-request.service.js';

const HOUR_MS = 3_600_000;

/** Response headers of the public booking surface, as for the estimate approval page (ADR-0041 §3). */
const PublicBookingHeaders = () =>
  applyDecorators(
    Header('Cache-Control', 'no-store'),
    Header('X-Robots-Tag', 'noindex'),
    Header('Referrer-Policy', 'no-referrer'),
  );

/**
 * The unauthenticated booking request routes (ADR-0041 §3, §4). The slug names the site; it never comes with a
 * tenant or site id. Unknown slug and flag off are the same 404.
 */
@ApiTags('public-online-booking')
@Controller('public/online-booking/:slug')
export class OnlineBookingPublicController {
  constructor(private readonly requests: OnlineBookingRequestService) {}

  @Public()
  @Get('altcha-challenge')
  @PublicBookingHeaders()
  @Throttle({
    [ONLINE_BOOKING_PUBLIC_IP_THROTTLER]: { limit: 120, ttl: HOUR_MS },
  })
  @ApiOperation({ summary: 'ALTCHA proof-of-work challenge' })
  @ApiOkResponse({ type: AltchaChallengeResponseDto })
  @ApiNotFoundResponse({ description: 'Unknown slug or online booking off.' })
  @ApiTooManyRequestsResponse({ description: 'Too many requests.' })
  challenge(@Param('slug') slug: string): Promise<AltchaChallengeResponseDto> {
    return this.requests.createChallenge(slug);
  }

  @Public()
  @Post('requests')
  @HttpCode(HttpStatus.ACCEPTED)
  @PublicBookingHeaders()
  @Throttle({
    [ONLINE_BOOKING_PUBLIC_IP_THROTTLER]: { limit: 10, ttl: HOUR_MS },
  })
  @ApiOperation({
    summary: 'Submit a booking request',
    description:
      'Stores an unverified request and sends a code. It occupies no bay.',
  })
  @ApiAcceptedResponse({ type: SubmitBookingRequestResponseDto })
  @ApiBadRequestResponse({ description: 'ALTCHA or fields invalid.' })
  @ApiNotFoundResponse({ description: 'Unknown slug or online booking off.' })
  @ApiTooManyRequestsResponse({ description: 'Too many requests.' })
  submit(
    @Param('slug') slug: string,
    @Body() dto: SubmitBookingRequestDto,
  ): Promise<SubmitBookingRequestResponseDto> {
    return this.requests.submit(slug, dto);
  }

  @Public()
  @Post('requests/:requestId/verify')
  @HttpCode(HttpStatus.OK)
  @PublicBookingHeaders()
  @Throttle({
    [ONLINE_BOOKING_PUBLIC_IP_THROTTLER]: { limit: 20, ttl: HOUR_MS },
  })
  @ApiOperation({
    summary: 'Verify the code and hold the slot',
    description:
      'Needs an Idempotency-Key header. The same key and payload returns the first hold; the same key with another payload is a conflict.',
  })
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ type: BookingHoldResponseDto })
  @ApiBadRequestResponse({ description: 'Code wrong or key missing.' })
  @ApiNotFoundResponse({ description: 'Unknown slug or online booking off.' })
  @ApiConflictResponse({
    description:
      'Slot taken, a limit was reached, or the key was used with another payload.',
  })
  @ApiGoneResponse({ description: 'Request or code expired.' })
  @ApiTooManyRequestsResponse({ description: 'Too many requests.' })
  verify(
    @Param('slug') slug: string,
    @Param('requestId', ResourceIdPipe) requestId: string,
    @Body() dto: VerifyBookingRequestDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
  ): Promise<BookingHoldResponseDto> {
    return this.requests.verify(slug, requestId, dto, idempotencyKey);
  }

  @Public()
  @Post('requests/:requestId/resend-code')
  @HttpCode(HttpStatus.NO_CONTENT)
  @PublicBookingHeaders()
  @Throttle({
    [ONLINE_BOOKING_PUBLIC_IP_THROTTLER]: { limit: 20, ttl: HOUR_MS },
  })
  @ApiOperation({
    summary: 'Send a new confirmation code',
    description:
      'The old code stops working. At most once per minute and 3 times per request.',
  })
  @ApiNoContentResponse({ description: 'A new code was sent.' })
  @ApiNotFoundResponse({ description: 'Unknown slug or online booking off.' })
  @ApiGoneResponse({ description: 'Request expired.' })
  @ApiTooManyRequestsResponse({
    description: 'Too soon, or the resend limit is reached.',
  })
  async resendCode(
    @Param('slug') slug: string,
    @Param('requestId', ResourceIdPipe) requestId: string,
  ): Promise<void> {
    await this.requests.resendCode(slug, requestId);
  }
}
