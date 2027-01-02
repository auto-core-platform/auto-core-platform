import {
  assertCustomerNameOnUpdate,
  assertCustomerNamePresent,
} from '../../customer/customer-name.validation.js';
import {
  ArgumentsHost,
  BadRequestException,
  ConflictException,
  NotFoundException,
  HttpException,
  HttpStatus,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { jest as esmJest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { TenantContextStorage } from '../services/tenant-context.storage.js';
import { ConflictError, NotFoundError } from '../errors/application-errors.js';
import { applyInProgress } from '../../import/import-job.errors.js';

const mockCaptureException =
  esmJest.fn<(exception: unknown) => string | undefined>();
esmJest.unstable_mockModule('@sentry/node', () => ({
  captureException: mockCaptureException,
  // The filter reads flush; Vitest throws when a mock does not name an export that is read.
  flush: undefined,
}));

const { GlobalExceptionFilter } = await import('./global-exception.filter.js');

function createBodyParserHttpError(options: {
  status: number;
  type: string;
  message: string;
  expose?: boolean;
}): Error {
  const error = new Error(options.message) as Error & {
    expose: boolean;
    status: number;
    statusCode: number;
    type: string;
  };
  error.expose = options.expose ?? true;
  error.status = options.status;
  error.statusCode = options.status;
  error.type = options.type;
  return error;
}

function createBodyDecompressionHttpError(options: {
  code: string;
  message: string;
  expose?: boolean;
  status?: number;
  type?: string;
}): Error {
  const error = new Error(options.message) as Error & {
    expose: boolean;
    status?: number;
    statusCode?: number;
    type?: string;
    code: string;
  };
  error.expose = options.expose ?? true;
  error.status = options.status ?? 400;
  error.statusCode = options.status ?? 400;
  if (options.type !== undefined) {
    error.type = options.type;
  }
  error.code = options.code;
  return error;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('GlobalExceptionFilter', () => {
  let filter: InstanceType<typeof GlobalExceptionFilter>;
  let mockStatus: jest.Mock;
  let mockJson: jest.Mock;
  let mockGetHeader: jest.Mock;
  let mockSetHeader: jest.Mock;
  let mockHost: ArgumentsHost;
  let mockLoggerError: jest.SpyInstance;
  let mockLoggerWarn: jest.SpyInstance;

  /** Response stand-in for a request whose headers have not been written yet. */
  const buildHost = (request: object = {}) =>
    ({
      switchToHttp: () => ({
        getResponse: () => ({
          status: mockStatus,
          getHeader: mockGetHeader,
          setHeader: mockSetHeader,
          headersSent: false,
        }),
        getRequest: () => request,
      }),
    }) as unknown as ArgumentsHost;

  beforeEach(() => {
    filter = new GlobalExceptionFilter();
    mockJson = jest.fn();
    mockStatus = jest.fn().mockReturnValue({ json: mockJson });
    mockGetHeader = jest.fn().mockReturnValue(undefined);
    mockSetHeader = jest.fn();

    mockHost = buildHost();

    mockLoggerError = jest
      .spyOn((filter as any).logger, 'error')
      .mockImplementation(() => undefined);
    mockLoggerWarn = jest
      .spyOn((filter as any).logger, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('attaches an HTTP status fallback code for string HttpExceptions', () => {
    const exception = new HttpException(
      'inspected_on must be a valid date',
      HttpStatus.BAD_REQUEST,
    );
    filter.catch(exception, mockHost);

    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 400,
        code: 'HTTP_400',
        message: 'inspected_on must be a valid date',
      }),
    );
  });

  it('formats standard HttpException with structured response and logs context', () => {
    TenantContextStorage.run(() => {
      TenantContextStorage.setUser({
        userId: 'user-1',
        email: 'test@example.com',
        role: 'ADMIN',
        tenantId: 'tenant-123',
      });
      TenantContextStorage.setRequestMeta({
        requestId: 'req-404',
        traceId: '00000000-0000-4000-8000-000000000001',
        source: 'API',
      });

      const exception = new HttpException(
        'Resource not found',
        HttpStatus.NOT_FOUND,
      );
      filter.catch(exception, mockHost);

      expect(mockStatus).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
      expect(mockJson).toHaveBeenCalledWith({
        statusCode: 404,
        message: 'Resource not found',
        error: 'Not Found',
        code: 'HTTP_404',
      });
    });
  });

  it('logs structured 500 error with requestId and tenantId', () => {
    TenantContextStorage.run(() => {
      TenantContextStorage.setUser({
        userId: 'user-err',
        email: 'user@example.com',
        role: 'MANAGER',
        tenantId: 'tenant-999',
      });
      TenantContextStorage.setRequestMeta({
        requestId: 'req-unhandled',
        traceId: '00000000-0000-4000-8000-000000000001',
        source: 'API',
      });

      const exception = new Error('Unexpected crash');
      filter.catch(exception, mockHost);

      expect(mockStatus).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(mockLoggerError).toHaveBeenCalledTimes(1);

      const loggedRaw = mockLoggerError.mock.calls[0][0];
      const logged = JSON.parse(loggedRaw);

      expect(logged).toEqual(
        expect.objectContaining({
          type: 'http_error',
          requestId: 'req-unhandled',
          statusCode: 500,
          errorName: 'Error',
          message: 'Unexpected crash',
          tenantId: 'tenant-999',
          actorId: 'user-err',
        }),
      );
    });
  });

  it('logs structured Prisma error with sanitized meta and requestId', () => {
    TenantContextStorage.run(() => {
      TenantContextStorage.setRequestMeta({
        requestId: 'req-prisma-1',
        traceId: '00000000-0000-4000-8000-000000000001',
        source: 'API',
      });

      const prismaError = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint failed',
        {
          code: 'P2002',
          clientVersion: '7.0.0',
          meta: { target: ['email'] },
        },
      );

      filter.catch(prismaError, mockHost);

      expect(mockStatus).toHaveBeenCalledWith(HttpStatus.CONFLICT);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 409,
          code: 'PRISMA_P2002',
        }),
      );
      expect(mockLoggerError).toHaveBeenCalledTimes(1);

      const loggedRaw = mockLoggerError.mock.calls[0][0];
      const logged = JSON.parse(loggedRaw);

      expect(logged).toEqual(
        expect.objectContaining({
          type: 'prisma_error',
          requestId: 'req-prisma-1',
          code: 'P2002',
          meta: { target: ['email'] },
        }),
      );
    });
  });

  it('maps Prisma P2020 (value out of range) to 400 without database details', () => {
    const prismaError = new Prisma.PrismaClientKnownRequestError(
      "Value out of range for the type. The column 'daily_rate_cents' is too large",
      {
        code: 'P2020',
        clientVersion: '7.0.0',
        meta: { driverAdapterError: 'daily_rate_cents' },
      },
    );

    filter.catch(prismaError, mockHost);

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    const body = mockJson.mock.calls[0][0] as { code: string; message: string };
    expect(body.code).toBe('NUMERIC_VALUE_OUT_OF_RANGE');
    expect(JSON.stringify(body)).not.toMatch(/daily_rate_cents|column|P2020/);
    // A client input error is not logged as a server error.
    expect(mockLoggerError).not.toHaveBeenCalled();
    expect(mockLoggerWarn).toHaveBeenCalledTimes(1);
  });

  it('never echoes a Prisma validation message, which quotes the query and tenant', () => {
    const exception = new Prisma.PrismaClientValidationError(
      'Invalid `prisma.inventoryTransaction.findMany()` invocation: tenant-999',
      { clientVersion: '7.0.0' },
    );

    filter.catch(exception, mockHost);

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(JSON.stringify(mockJson.mock.calls[0][0])).not.toMatch(
      /prisma|tenant-999/i,
    );
  });

  it('handles Domain ApplicationErrors properly', () => {
    const exception = new ConflictError('Order conflict');
    filter.catch(exception, mockHost);

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 409,
        message: 'Order conflict',
        error: 'Conflict',
        code: 'HTTP_409',
      }),
    );
  });

  describe('production 5xx masking', () => {
    const originalNodeEnv = process.env.NODE_ENV;

    afterEach(() => {
      process.env.NODE_ENV = originalNodeEnv;
    });

    it('masks unexpected 5xx responses in production and names the request id', () => {
      process.env.NODE_ENV = 'production';
      const exception = new HttpException(
        'Database connection lost',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
      TenantContextStorage.run(() => {
        TenantContextStorage.setRequestMeta({
          requestId: 'req-masked-1',
          traceId: '00000000-0000-4000-8000-000000000004',
          source: 'API',
        });
        filter.catch(exception, mockHost);
      });

      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 500,
          message: 'Something went wrong (ref: req-masked-1)',
          requestId: 'req-masked-1',
        }),
      );
      expect(mockJson.mock.calls[0][0]).toMatchObject({ code: 'HTTP_500' });
    });

    it('AUT-3465: never returns Prisma client text, even outside production', () => {
      process.env.NODE_ENV = 'development';
      filter.catch(
        new Prisma.PrismaClientValidationError(
          'Invalid `prisma.revenueGroup.findMany()` invocation',
          { clientVersion: 'test' },
        ),
        mockHost,
      );

      expect(mockStatus).toHaveBeenCalledWith(500);
      expect(JSON.stringify(mockJson.mock.calls[0][0])).not.toContain('prisma.');
    });

    it('masks production 5xx even when operational is true without an allowlisted code', () => {
      process.env.NODE_ENV = 'production';
      const exception = new HttpException(
        {
          operational: true,
          message: 'database password leaked',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
      filter.catch(exception, mockHost);

      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 500,
          message: expect.stringMatching(
            /^Something went wrong \(ref: [0-9a-f-]{36}\)$/,
          ),
        }),
      );
      expect(mockJson.mock.calls[0][0]).toMatchObject({ code: 'HTTP_500' });
    });

    it('preserves CHECK_IN_COMPLETED in production responses', () => {
      process.env.NODE_ENV = 'production';
      const exception = new ConflictException({
        code: 'CHECK_IN_COMPLETED',
        message: 'Completed check-in cannot be changed.',
      });
      filter.catch(exception, mockHost);

      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 409,
          code: 'CHECK_IN_COMPLETED',
        }),
      );
    });

    it('preserves client-safe operational 503 codes and messages in production', () => {
      process.env.NODE_ENV = 'production';
      const exception = new ServiceUnavailableException({
        code: 'INVOICE_BRANDING_WRITER_DISABLED',
        message:
          'Invoice commitment is temporarily unavailable while branded invoice issuance is disabled.',
      });
      filter.catch(exception, mockHost);

      expect(mockStatus).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 503,
          message:
            'Invoice commitment is temporarily unavailable while branded invoice issuance is disabled.',
          code: 'INVOICE_BRANDING_WRITER_DISABLED',
        }),
      );
      expect(mockLoggerError).not.toHaveBeenCalled();
      expect(mockLoggerWarn).toHaveBeenCalledTimes(1);
    });
  });

  it.each([
    [
      'CUSTOM_FIELD_PURPOSE_REQUIRED',
      HttpStatus.UNPROCESSABLE_ENTITY,
      UnprocessableEntityException,
    ],
    ['CUSTOM_FIELD_KEY_CONFLICT', HttpStatus.CONFLICT, ConflictException],
    [
      'CUSTOM_FIELD_ART9_BLOCKED',
      HttpStatus.UNPROCESSABLE_ENTITY,
      UnprocessableEntityException,
    ],
    [
      'CUSTOM_FIELD_VALUE_INVALID',
      HttpStatus.UNPROCESSABLE_ENTITY,
      UnprocessableEntityException,
    ],
    [
      'CUSTOM_FIELD_UNKNOWN_OR_ARCHIVED',
      HttpStatus.UNPROCESSABLE_ENTITY,
      UnprocessableEntityException,
    ],
    [
      'CUSTOM_FIELD_ART9_CONFIRMATION_REQUIRED',
      HttpStatus.UNPROCESSABLE_ENTITY,
      UnprocessableEntityException,
    ],
    [
      'CUSTOM_FIELD_LIMIT_EXCEEDED',
      HttpStatus.UNPROCESSABLE_ENTITY,
      UnprocessableEntityException,
    ],
    ['CUSTOM_FIELD_NOT_FOUND', HttpStatus.NOT_FOUND, NotFoundException],
    [
      'CUSTOM_FIELD_SELECT_OPTIONS_REQUIRED',
      HttpStatus.UNPROCESSABLE_ENTITY,
      UnprocessableEntityException,
    ],
  ] as const)(
    'keeps %s and drops extra fields (%s)',
    (code, status, ExceptionType) => {
      filter.catch(
        new ExceptionType({
          code,
          message: 'custom field gate',
          matchedKeywords: ['religion'],
        }),
        mockHost,
      );

      expect(mockStatus).toHaveBeenCalledWith(status);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: status,
          code,
        }),
      );
      expect(mockJson.mock.calls[0][0]).not.toHaveProperty('matchedKeywords');
    },
  );

  it('sends CUSTOMER_NAME_REQUIRED on the wire for a nameless customer (POST and PATCH share the helper)', () => {
    const thrown = (run: () => void): unknown => {
      try {
        run();
      } catch (error) {
        return error;
      }
      return undefined;
    };
    const create = thrown(() =>
      assertCustomerNamePresent({ first_name: '', last_name: ' ' }),
    );
    const patch = thrown(() =>
      assertCustomerNameOnUpdate(
        { type: 'PRIVATE', first_name: '', last_name: 'Muster' },
        { last_name: '   ' },
      ),
    );

    for (const exception of [create, patch]) {
      mockJson.mockClear();
      filter.catch(exception, mockHost);
      expect(mockStatus).toHaveBeenLastCalledWith(HttpStatus.BAD_REQUEST);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 400,
          code: 'CUSTOMER_NAME_REQUIRED',
        }),
      );
    }
  });

  it('uses an HTTP status fallback code for non-allowlisted HttpException responses', () => {
    const exception = new UnprocessableEntityException({
      code: 'INTERNAL_LEDGER_STATE_UNLISTED',
      message: 'Ledger state is inconsistent.',
    });
    filter.catch(exception, mockHost);

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 422,
        message: 'Ledger state is inconsistent.',
        code: 'HTTP_422',
      }),
    );
  });

  it('keeps an unlisted accounting-export-shaped code as HTTP_422', () => {
    filter.catch(
      new UnprocessableEntityException({
        code: 'EXPORT_NOT_A_WIRE_CODE',
        message: 'This code is not a client-safe export gate.',
      }),
      mockHost,
    );

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 422,
        message: 'This code is not a client-safe export gate.',
        code: 'HTTP_422',
      }),
    );
  });

  it.each([
    [
      'EXPORT_PERIOD_NOT_CLOSED',
      422,
      'Export period is not closed.',
      UnprocessableEntityException,
    ],
    [
      'EXPORT_RANGE_CROSSES_FISCAL_YEAR',
      422,
      'Export range must stay within one fiscal year.',
      UnprocessableEntityException,
    ],
    [
      'EXPORT_PROFILE_DISABLED',
      422,
      'Accounting export profile is not enabled.',
      UnprocessableEntityException,
    ],
    [
      'EXPORT_PREVIEW_STALE',
      409,
      'Preview hash is stale. Run preview again before generating.',
      ConflictException,
    ],
    [
      'EXPORT_OVERLAP_NOT_ACKNOWLEDGED',
      422,
      'Overlapping export runs require acknowledgement.',
      UnprocessableEntityException,
    ],
    [
      'FISCAL_LOCK_DATE_CANNOT_REWIND',
      422,
      'Fiscal lock date cannot be cleared or moved to an earlier date.',
      UnprocessableEntityException,
    ],
    [
      'FISCAL_LOCK_DATE_MUST_BE_PAST',
      422,
      'Fiscal lock date must be before today.',
      UnprocessableEntityException,
    ],
    [
      'FISCAL_PERIOD_LOCKED',
      422,
      'Transaction date is in a locked fiscal period.',
      UnprocessableEntityException,
    ],
  ] as const)(
    'forwards %s with its status and message',
    (code, statusCode, message, ExceptionType) => {
      filter.catch(new ExceptionType({ code, message }), mockHost);

      expect(mockStatus).toHaveBeenCalledWith(statusCode);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({ statusCode, message, code }),
      );
    },
  );

  it('forwards field_issues for listing readiness 422 responses', () => {
    const exception = new UnprocessableEntityException({
      code: 'VEHICLE_LISTING_NOT_READY',
      message: 'Listing is not ready for an active marketplace offer.',
      field_issues: [
        {
          field: 'vat_display',
          code: 'LISTING_VAT_DISPLAY_REQUIRED',
          message: 'VAT display (STANDARD or MARGIN) must be confirmed.',
        },
      ],
    });
    filter.catch(exception, mockHost);

    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 422,
        code: 'VEHICLE_LISTING_NOT_READY',
        field_issues: [
          { field: 'vat_display', code: 'LISTING_VAT_DISPLAY_REQUIRED' },
        ],
      }),
    );
  });

  it('adds the request id to 5xx bodies so the user can quote it', () => {
    TenantContextStorage.run(() => {
      TenantContextStorage.setRequestMeta({
        requestId: 'req-5xx-1',
        traceId: '00000000-0000-4000-8000-000000000002',
        source: 'API',
      });
      filter.catch(new Error('Unexpected failure'), mockHost);
    });

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 500, requestId: 'req-5xx-1' }),
    );
  });

  it('leaves the request id out of 4xx bodies', () => {
    TenantContextStorage.run(() => {
      TenantContextStorage.setRequestMeta({
        requestId: 'req-4xx-1',
        traceId: '00000000-0000-4000-8000-000000000003',
        source: 'API',
      });
      filter.catch(new ConflictException('Plain conflict'), mockHost);
    });

    expect(mockJson.mock.calls[0][0]).not.toHaveProperty('requestId');
  });

  it('forwards the order id and number for an active-order conflict', () => {
    filter.catch(
      new ConflictException({
        code: 'VEHICLE_HAS_ACTIVE_ORDER',
        message: 'Vehicle already has active order WO-2026-0007',
        orderId: 'wo-live',
        orderNumber: 'WO-2026-0007',
      }),
      mockHost,
    );

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(mockJson).toHaveBeenCalledWith({
      statusCode: 409,
      message: 'Vehicle already has active order WO-2026-0007',
      error: 'Conflict',
      code: 'VEHICLE_HAS_ACTIVE_ORDER',
      orderId: 'wo-live',
      orderNumber: 'WO-2026-0007',
      params: {
        orderId: 'wo-live',
        orderNumber: 'WO-2026-0007',
      },
    });
  });

  it('forwards the occupying order number for an occupied staging tote', () => {
    filter.catch(
      new ConflictException({
        code: 'STAGING_TOTE_OCCUPIED',
        message: 'Staging tote is held by WO-2026-0004',
        orderNumber: 'WO-2026-0004',
      }),
      mockHost,
    );

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(mockJson).toHaveBeenCalledWith({
      statusCode: 409,
      message: 'Staging tote is held by WO-2026-0004',
      error: 'Conflict',
      code: 'STAGING_TOTE_OCCUPIED',
      orderNumber: 'WO-2026-0004',
      params: { orderNumber: 'WO-2026-0004' },
    });
  });

  it('forwards the live apply lease for an import apply conflict', () => {
    const leaseExpiresAt = '2026-10-28T12:00:00.000Z';
    filter.catch(applyInProgress(leaseExpiresAt), mockHost);

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(mockJson).toHaveBeenCalledWith({
      statusCode: 409,
      message: 'Import job is already being applied',
      error: 'Conflict',
      code: 'IMPORT_APPLY_IN_PROGRESS',
      leaseExpiresAt,
      params: { leaseExpiresAt },
    });
  });

  it('forwards an explicit null lease for an import apply conflict', () => {
    filter.catch(applyInProgress(), mockHost);

    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 409,
        code: 'IMPORT_APPLY_IN_PROGRESS',
        leaseExpiresAt: null,
        params: { leaseExpiresAt: null },
      }),
    );
  });

  it('forwards the stable code of a 422 Gewährleistung shortening rejection', () => {
    filter.catch(
      new UnprocessableEntityException({
        code: 'GEWAEHRLEISTUNG_FIRST_REGISTRATION_REQUIRED',
        message:
          'Für die Verkürzung ist das Datum der Erstzulassung erforderlich.',
      }),
      mockHost,
    );

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(mockJson).toHaveBeenCalledWith({
      statusCode: 422,
      message:
        'Für die Verkürzung ist das Datum der Erstzulassung erforderlich.',
      error: 'Unprocessable Entity',
      code: 'GEWAEHRLEISTUNG_FIRST_REGISTRATION_REQUIRED',
    });
  });

  it('forwards VEHICLE_PHOTO_TOO_LARGE on 413 responses', () => {
    const exception = new PayloadTooLargeException({
      code: 'VEHICLE_PHOTO_TOO_LARGE',
      message: 'Vehicle photo exceeds the 10 MiB upload limit.',
    });
    filter.catch(exception, mockHost);

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.PAYLOAD_TOO_LARGE);
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 413,
        code: 'VEHICLE_PHOTO_TOO_LARGE',
        message: 'Vehicle photo exceeds the 10 MiB upload limit.',
      }),
    );
  });

  it('forwards VEHICLE_PHOTO_TYPE_UNSUPPORTED on 415 responses', () => {
    const exception = new UnsupportedMediaTypeException({
      code: 'VEHICLE_PHOTO_TYPE_UNSUPPORTED',
      message: 'Vehicle photos must be JPEG, PNG, or WebP.',
    });
    filter.catch(exception, mockHost);

    expect(mockStatus).toHaveBeenCalledWith(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 415,
        code: 'VEHICLE_PHOTO_TYPE_UNSUPPORTED',
        message: 'Vehicle photos must be JPEG, PNG, or WebP.',
      }),
    );
  });

  it('uses HTTP_413 when a 413 response has no domain code', () => {
    const exception = new PayloadTooLargeException('Payload too large');
    filter.catch(exception, mockHost);

    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 413,
        code: 'HTTP_413',
      }),
    );
  });

  it('uses HTTP_4XX for unmapped 4xx statuses', () => {
    const exception = new HttpException('Gone', HttpStatus.GONE);
    filter.catch(exception, mockHost);

    expect(mockJson).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 410,
        code: 'HTTP_4XX',
      }),
    );
  });

  it('does not forward order fields for codes outside the allowlist', () => {
    filter.catch(
      new ConflictException({
        code: 'SOMETHING_ELSE',
        message: 'Conflict',
        orderId: 'wo-live',
      }),
      mockHost,
    );

    expect(mockJson.mock.calls[0][0]).not.toHaveProperty('orderId');
    expect(mockJson.mock.calls[0][0]).toMatchObject({ code: 'HTTP_409' });
  });

  describe('body-parser http-errors (AUT-731)', () => {
    beforeEach(() => {
      mockCaptureException.mockReset();
    });

    it('maps entity.too.large to 413 without Sentry capture', () => {
      const exception = createBodyParserHttpError({
        status: 413,
        type: 'entity.too.large',
        message: 'request entity too large',
      });
      TenantContextStorage.run(() => {
        TenantContextStorage.setRequestMeta({
          requestId: 'req-413',
          traceId: '00000000-0000-4000-8000-000000000010',
          source: 'API',
        });
        filter.catch(exception, mockHost);
      });

      expect(mockStatus).toHaveBeenCalledWith(413);
      expect(mockJson).toHaveBeenCalledWith({
        statusCode: 413,
        message: 'request entity too large',
        error: 'Payload Too Large',
        code: 'HTTP_413',
      });
      expect(mockCaptureException).not.toHaveBeenCalled();
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        JSON.stringify({ type: 'entity.too.large', requestId: 'req-413' }),
      );
      expect(mockLoggerError).not.toHaveBeenCalled();
    });

    it('maps entity.parse.failed to 400 without Sentry capture', () => {
      const exception = createBodyParserHttpError({
        status: 400,
        type: 'entity.parse.failed',
        message: 'Unexpected token o in JSON at position 1',
      });
      filter.catch(exception, mockHost);

      expect(mockStatus).toHaveBeenCalledWith(400);
      expect(mockJson).toHaveBeenCalledWith({
        statusCode: 400,
        message: 'Unexpected token o in JSON at position 1',
        error: 'Bad Request',
        code: 'HTTP_400',
      });
      expect(mockCaptureException).not.toHaveBeenCalled();
    });

    it('maps encoding.unsupported to 415 without Sentry capture', () => {
      const exception = createBodyParserHttpError({
        status: 415,
        type: 'encoding.unsupported',
        message: 'unsupported content encoding "compress"',
      });
      filter.catch(exception, mockHost);

      expect(mockStatus).toHaveBeenCalledWith(415);
      expect(mockJson).toHaveBeenCalledWith({
        statusCode: 415,
        message: 'unsupported content encoding "compress"',
        error: 'Unsupported Media Type',
        code: 'HTTP_415',
      });
      expect(mockCaptureException).not.toHaveBeenCalled();
    });

    it('logs and echoes a request id on the 415 encoding.unsupported path (AUT-746)', () => {
      const exception = createBodyParserHttpError({
        status: 415,
        type: 'encoding.unsupported',
        message: 'unsupported content encoding "compress"',
      });
      filter.catch(exception, mockHost);

      const loggedRequestId = JSON.parse(
        mockLoggerWarn.mock.calls[0][0] as string,
      ).requestId as string;
      expect(loggedRequestId).toMatch(UUID_PATTERN);
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        JSON.stringify({
          type: 'encoding.unsupported',
          requestId: loggedRequestId,
        }),
      );
      expect(mockSetHeader).toHaveBeenCalledWith(
        'x-request-id',
        loggedRequestId,
      );
    });

    it('keeps expose=false 413 errors as 500 with Sentry capture', () => {
      mockCaptureException.mockReturnValue('evt-bp');
      const exception = createBodyParserHttpError({
        status: 413,
        type: 'entity.too.large',
        message: 'hidden',
        expose: false,
      });
      filter.catch(exception, mockHost);

      expect(mockStatus).toHaveBeenCalledWith(500);
      expect(mockCaptureException.mock.calls[0]?.[0]).toBe(exception);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 500,
          code: 'HTTP_500',
          eventId: 'evt-bp',
        }),
      );
    });

    it('does not map expose=true 5xx body-parser errors', () => {
      mockCaptureException.mockReturnValue('evt-5xx-bp');
      const exception = createBodyParserHttpError({
        status: 503,
        type: 'entity.too.large',
        message: 'upstream',
      });
      filter.catch(exception, mockHost);

      expect(mockStatus).toHaveBeenCalledWith(500);
      expect(mockCaptureException.mock.calls[0]?.[0]).toBe(exception);
    });

    it('maps request.size.invalid to 400 without Sentry capture', () => {
      const exception = createBodyParserHttpError({
        status: 400,
        type: 'request.size.invalid',
        message: 'request size did not match content length',
      });
      TenantContextStorage.run(() => {
        TenantContextStorage.setRequestMeta({
          requestId: 'req-size-invalid',
          traceId: '00000000-0000-4000-8000-000000000011',
          source: 'API',
        });
        filter.catch(exception, mockHost);
      });

      expect(mockStatus).toHaveBeenCalledWith(400);
      expect(mockJson).toHaveBeenCalledWith({
        statusCode: 400,
        message: 'request size did not match content length',
        error: 'Bad Request',
        code: 'HTTP_400',
      });
      expect(mockCaptureException).not.toHaveBeenCalled();
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        JSON.stringify({
          type: 'request.size.invalid',
          requestId: 'req-size-invalid',
        }),
      );
    });
  });

  describe('body decompression http-errors (AUT-744)', () => {
    beforeEach(() => {
      mockCaptureException.mockReset();
    });

    it('preserves the safe decompression message when Nest wraps a parser error', () => {
      const cause = createBodyDecompressionHttpError({
        code: 'Z_DATA_ERROR',
        message: 'incorrect header check',
      });
      filter.catch(new HttpException(cause.message, 400, { cause }), mockHost);

      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 400,
          message: 'Invalid request body encoding',
        }),
      );
    });

    it('maps a wrapped Z_DATA_ERROR to 400 with a generic message without Sentry capture', () => {
      const exception = createBodyDecompressionHttpError({
        code: 'Z_DATA_ERROR',
        message: 'incorrect header check',
      });
      TenantContextStorage.run(() => {
        TenantContextStorage.setRequestMeta({
          requestId: 'req-zlib',
          traceId: '00000000-0000-4000-8000-000000000012',
          source: 'API',
        });
        filter.catch(exception, mockHost);
      });

      expect(mockStatus).toHaveBeenCalledWith(400);
      expect(mockJson).toHaveBeenCalledWith({
        statusCode: 400,
        message: 'Invalid request body encoding',
        error: 'Bad Request',
        code: 'HTTP_400',
      });
      expect(mockCaptureException).not.toHaveBeenCalled();
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        JSON.stringify({
          type: 'body_decompression_error',
          requestId: 'req-zlib',
        }),
      );
      expect(mockLoggerError).not.toHaveBeenCalled();
    });

    it('maps a corrupt brotli body to 400 with a generic message (AUT-746)', () => {
      const exception = createBodyDecompressionHttpError({
        code: 'ERR__ERROR_FORMAT_PADDING_2',
        message: 'Decompression failed',
      });
      TenantContextStorage.run(() => {
        TenantContextStorage.setRequestMeta({
          requestId: 'req-brotli',
          traceId: '00000000-0000-4000-8000-000000000014',
          source: 'API',
        });
        filter.catch(exception, mockHost);
      });

      expect(mockStatus).toHaveBeenCalledWith(400);
      expect(mockJson).toHaveBeenCalledWith({
        statusCode: 400,
        message: 'Invalid request body encoding',
        error: 'Bad Request',
        code: 'HTTP_400',
      });
      expect(mockCaptureException).not.toHaveBeenCalled();
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        JSON.stringify({
          type: 'body_decompression_error',
          requestId: 'req-brotli',
        }),
      );
      expect(mockLoggerError).not.toHaveBeenCalled();
    });

    it('keeps a bare zlib error without status as 500 with Sentry capture', () => {
      mockCaptureException.mockReturnValue('evt-zlib');
      const exception = new Error('incorrect header check') as Error & {
        code: string;
      };
      exception.code = 'Z_DATA_ERROR';
      filter.catch(exception, mockHost);

      expect(mockStatus).toHaveBeenCalledWith(500);
      expect(mockCaptureException.mock.calls[0]?.[0]).toBe(exception);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({
          statusCode: 500,
          code: 'HTTP_500',
          eventId: 'evt-zlib',
        }),
      );
      expect(mockLoggerWarn).not.toHaveBeenCalled();
    });
  });

  describe('request id when the body parsers fail (AUT-746)', () => {
    const bodyParseFailure = () =>
      createBodyParserHttpError({
        status: 400,
        type: 'entity.parse.failed',
        message: 'Unexpected end of JSON input',
      });

    const loggedRequestId = () =>
      JSON.parse(mockLoggerWarn.mock.calls[0][0] as string).requestId as string;

    it('generates a request id, logs it and sets it on the response', () => {
      filter.catch(bodyParseFailure(), mockHost);

      expect(loggedRequestId()).toMatch(UUID_PATTERN);
      expect(mockSetHeader).toHaveBeenCalledWith(
        'x-request-id',
        loggedRequestId(),
      );
      expect(mockJson.mock.calls[0][0]).not.toHaveProperty('requestId');
    });

    it('logs and echoes a validated client request id', () => {
      filter.catch(
        bodyParseFailure(),
        buildHost({ headers: { 'x-request-id': ['  ', ' client-req-746 '] } }),
      );

      expect(mockLoggerWarn).toHaveBeenCalledWith(
        JSON.stringify({
          type: 'entity.parse.failed',
          requestId: 'client-req-746',
        }),
      );
      expect(mockSetHeader).toHaveBeenCalledWith(
        'x-request-id',
        'client-req-746',
      );
    });

    it('ignores a whitespace-only client request id and generates one', () => {
      filter.catch(
        bodyParseFailure(),
        buildHost({ headers: { 'x-request-id': '   ' } }),
      );

      expect(loggedRequestId()).toMatch(UUID_PATTERN);
    });

    it('ignores an oversized client request id and generates one', () => {
      filter.catch(
        bodyParseFailure(),
        buildHost({ headers: { 'x-request-id': 'a'.repeat(129) } }),
      );

      const generated = loggedRequestId();
      expect(generated).toMatch(UUID_PATTERN);
      expect(mockSetHeader).toHaveBeenCalledWith('x-request-id', generated);
    });

    it('ignores a client request id with a disallowed character and generates one', () => {
      filter.catch(
        bodyParseFailure(),
        buildHost({ headers: { 'x-request-id': 'bad id/slash' } }),
      );

      const generated = loggedRequestId();
      expect(generated).toMatch(UUID_PATTERN);
      expect(mockSetHeader).toHaveBeenCalledWith('x-request-id', generated);
    });

    it('falls back to the response x-request-id header when ALS and inbound are both missing', () => {
      mockGetHeader.mockReturnValue('req-echoed-from-middleware');
      filter.catch(bodyParseFailure(), mockHost);

      expect(loggedRequestId()).toBe('req-echoed-from-middleware');
    });

    it('keeps the middleware request id and does not overwrite the header', () => {
      mockGetHeader.mockReturnValue('req-from-middleware');

      TenantContextStorage.run(() => {
        TenantContextStorage.setRequestMeta({
          requestId: 'req-from-middleware',
          traceId: '00000000-0000-4000-8000-000000000013',
          source: 'API',
        });
        filter.catch(bodyParseFailure(), mockHost);
      });

      expect(mockLoggerWarn).toHaveBeenCalledWith(
        JSON.stringify({
          type: 'entity.parse.failed',
          requestId: 'req-from-middleware',
        }),
      );
      expect(mockSetHeader).not.toHaveBeenCalledWith(
        'x-request-id',
        expect.anything(),
      );
    });
  });

  describe('handleHttpException characterization (AUT-672)', () => {
    const originalNodeEnv = process.env.NODE_ENV;

    beforeEach(() => {
      mockCaptureException.mockReset();
    });

    afterEach(() => {
      process.env.NODE_ENV = originalNodeEnv;
    });

    const body = () => mockJson.mock.calls[0][0] as Record<string, unknown>;

    const withContext = (
      ctx: { requestId?: string; tenantId?: string; userId?: string },
      run: () => void,
    ) =>
      TenantContextStorage.run(() => {
        if (ctx.tenantId || ctx.userId) {
          TenantContextStorage.setUser({
            userId: ctx.userId ?? 'user-x',
            email: 'ctx@example.com',
            role: 'ADMIN',
            tenantId: ctx.tenantId ?? 'tenant-x',
          });
        }
        if (ctx.requestId) {
          TenantContextStorage.setRequestMeta({
            requestId: ctx.requestId,
            traceId: '00000000-0000-4000-8000-000000000009',
            source: 'API',
          });
        }
        run();
      });

    describe('response format (non-production)', () => {
      it('keeps the key order statusCode, message, error, code, params details, eventId, requestId', () => {
        mockCaptureException.mockReturnValue('evt-order');
        withContext({ requestId: 'req-order' }, () =>
          filter.catch(
            new ServiceUnavailableException({
              code: 'VEHICLE_HAS_ACTIVE_ORDER',
              message: 'Busy',
              error: 'Service Unavailable',
              orderId: 'wo-1',
              orderNumber: 'WO-1',
            }),
            mockHost,
          ),
        );

        expect(Object.keys(body())).toEqual([
          'statusCode',
          'message',
          'error',
          'code',
          'orderId',
          'orderNumber',
          'params',
          'eventId',
          'requestId',
        ]);
      });

      it('formats a string response without an error field and names the status', () => {
        filter.catch(
          new HttpException('plain', HttpStatus.BAD_REQUEST),
          mockHost,
        );

        expect(mockStatus).toHaveBeenCalledWith(400);
        expect(body()).toEqual({
          statusCode: 400,
          message: 'plain',
          error: 'Bad Request',
          code: 'HTTP_400',
        });
      });

      it('takes message and error from an object response', () => {
        filter.catch(
          new BadRequestException({
            message: 'Invalid input',
            error: 'Custom Error',
          }),
          mockHost,
        );

        expect(body()).toEqual({
          statusCode: 400,
          message: 'Invalid input',
          error: 'Custom Error',
          code: 'HTTP_400',
        });
      });

      it('passes a validation-error message array through unchanged', () => {
        const messages = [
          'name must be a string',
          'qty must not be less than 1',
        ];
        filter.catch(
          new BadRequestException({
            statusCode: 400,
            message: messages,
            error: 'Bad Request',
          }),
          mockHost,
        );

        expect(body()).toEqual({
          statusCode: 400,
          message: messages,
          error: 'Bad Request',
          code: 'HTTP_400',
        });
      });

      it('falls back to the exception message when the object response has a falsy message', () => {
        filter.catch(
          new HttpException(
            { message: null, error: 'Teapot' },
            HttpStatus.I_AM_A_TEAPOT,
          ),
          mockHost,
        );

        expect(body()).toEqual({
          statusCode: 418,
          message: 'Http Exception',
          error: 'Teapot',
          code: 'HTTP_4XX',
        });
      });

      it('falls back to the exception message when the object response has no message', () => {
        filter.catch(
          new HttpException({ error: 'Teapot' }, HttpStatus.I_AM_A_TEAPOT),
          mockHost,
        );

        expect(body()).toMatchObject({
          message: 'Http Exception',
          error: 'Teapot',
        });
      });

      it('names the status when the object response has no error', () => {
        filter.catch(
          new BadRequestException({ message: 'No error field' }),
          mockHost,
        );

        expect(body()).toEqual({
          statusCode: 400,
          message: 'No error field',
          error: 'Bad Request',
          code: 'HTTP_400',
        });
      });

      it('names unmapped statuses from the HttpStatus enum, or Error when unknown', () => {
        filter.catch(new HttpException('Gone', HttpStatus.GONE), mockHost);
        expect(body()).toMatchObject({ statusCode: 410, error: 'GONE' });

        mockJson.mockClear();
        filter.catch(new HttpException('Odd', 499), mockHost);
        expect(body()).toMatchObject({ statusCode: 499, error: 'Error' });
      });

      it('keeps an allowlisted code on a 4xx response', () => {
        filter.catch(
          new ConflictException({ code: 'CHECK_IN_EXISTS', message: 'Exists' }),
          mockHost,
        );

        expect(body()).toEqual({
          statusCode: 409,
          message: 'Exists',
          error: 'Conflict',
          code: 'CHECK_IN_EXISTS',
        });
      });

      it('answers a coded 409 without text with its code, never "Conflict Exception" (AUT-2477)', () => {
        filter.catch(
          new ConflictException({ code: 'REVENUE_GROUP_NAME_TAKEN' }),
          mockHost,
        );

        expect(body()).toMatchObject({
          statusCode: 409,
          code: 'REVENUE_GROUP_NAME_TAKEN',
          message: 'REVENUE_GROUP_NAME_TAKEN',
        });
        expect(JSON.stringify(body())).not.toMatch(/Conflict Exception/);
      });

      it.each([
        'TYRE_SET_LOCATION_REQUIRED',
        'TYRE_SET_VEHICLE_CUSTOMER_MISMATCH',
      ])(
        'keeps %s on a 422 instead of HTTP_422 with an English sentence (AUT-2477)',
        (code) => {
          filter.catch(new UnprocessableEntityException({ code }), mockHost);

          expect(body()).toMatchObject({
            statusCode: 422,
            code,
            message: code,
          });
          expect(body().code).not.toBe('HTTP_422');
        },
      );

      it('ignores a non-string code and a non-allowlisted code on a 4xx response', () => {
        filter.catch(
          new ConflictException({ code: 42, message: 'Numeric' }),
          mockHost,
        );
        expect(body()).toMatchObject({ code: 'HTTP_409' });

        mockJson.mockClear();
        filter.catch(
          new ConflictException({
            code: 'NOT_ON_THE_LIST',
            message: 'Unlisted',
          }),
          mockHost,
        );
        expect(body()).toMatchObject({ code: 'HTTP_409', message: 'Unlisted' });
      });

      it('forwards allowlisted order fields as flat keys and as params', () => {
        filter.catch(
          new ConflictException({
            code: 'VEHICLE_HAS_ACTIVE_ORDER',
            message: 'Active order',
            params: { orderNumber: 'WO-7' },
            orderId: 'wo-7',
          }),
          mockHost,
        );

        expect(body()).toEqual({
          statusCode: 409,
          message: 'Active order',
          error: 'Conflict',
          code: 'VEHICLE_HAS_ACTIVE_ORDER',
          orderId: 'wo-7',
          orderNumber: 'WO-7',
          params: { orderId: 'wo-7', orderNumber: 'WO-7' },
        });
      });

      it('omits params and detail keys when an allowlisted code carries no allowed field values', () => {
        filter.catch(
          new ConflictException({
            code: 'VEHICLE_HAS_ACTIVE_ORDER',
            message: 'Active order',
            orderId: { nested: true },
          }),
          mockHost,
        );

        expect(body()).toEqual({
          statusCode: 409,
          message: 'Active order',
          error: 'Conflict',
          code: 'VEHICLE_HAS_ACTIVE_ORDER',
        });
      });

      it('forwards sanitized field_issues only for VEHICLE_LISTING_NOT_READY', () => {
        filter.catch(
          new UnprocessableEntityException({
            code: 'VEHICLE_LISTING_NOT_READY',
            message: 'Not ready',
            field_issues: [
              {
                field: 'price',
                code: 'LISTING_PRICE_REQUIRED',
                message: 'secret text',
              },
              { code: 'NO_FIELD' },
            ],
          }),
          mockHost,
        );
        expect(body()).toEqual({
          statusCode: 422,
          message: 'Not ready',
          error: 'Unprocessable Entity',
          code: 'VEHICLE_LISTING_NOT_READY',
          field_issues: [{ field: 'price', code: 'LISTING_PRICE_REQUIRED' }],
        });

        mockJson.mockClear();
        filter.catch(
          new UnprocessableEntityException({
            code: 'LISTING_PRICE_REQUIRED',
            message: 'Other code',
            field_issues: [{ field: 'price' }],
          }),
          mockHost,
        );
        expect(body()).not.toHaveProperty('field_issues');
      });

      it('does not log or mask a 5xx response outside production', () => {
        withContext({ requestId: 'req-dev-5xx', tenantId: 't-1' }, () =>
          filter.catch(
            new HttpException(
              {
                code: 'NOT_ON_THE_LIST',
                message: 'Leaky detail',
                orderId: 'wo-1',
              },
              HttpStatus.INTERNAL_SERVER_ERROR,
            ),
            mockHost,
          ),
        );

        expect(mockLoggerError).not.toHaveBeenCalled();
        expect(mockLoggerWarn).not.toHaveBeenCalled();
        expect(body()).toEqual({
          statusCode: 500,
          message: 'Leaky detail',
          error: 'Internal Server Error',
          code: 'HTTP_500',
          requestId: 'req-dev-5xx',
        });
      });

      it('keeps an allowlisted code on a 5xx response outside production', () => {
        filter.catch(
          new ServiceUnavailableException({
            code: 'INVOICE_BRANDING_WRITER_DISABLED',
            message: 'Disabled',
          }),
          mockHost,
        );

        expect(mockLoggerWarn).not.toHaveBeenCalled();
        expect(body()).toMatchObject({
          statusCode: 503,
          message: 'Disabled',
          code: 'INVOICE_BRANDING_WRITER_DISABLED',
        });
      });
    });

    describe('production logging and masking', () => {
      beforeEach(() => {
        process.env.NODE_ENV = 'production';
      });

      it('does not log or mask a 4xx response', () => {
        withContext({ requestId: 'req-prod-4xx', tenantId: 't-1' }, () =>
          filter.catch(
            new ConflictException({
              code: 'NOT_ON_THE_LIST',
              message: 'Visible 4xx',
            }),
            mockHost,
          ),
        );

        expect(mockLoggerError).not.toHaveBeenCalled();
        expect(mockLoggerWarn).not.toHaveBeenCalled();
        expect(body()).toEqual({
          statusCode: 409,
          message: 'Visible 4xx',
          error: 'Conflict',
          code: 'HTTP_409',
        });
      });

      it('masks and logs an unexpected 5xx with the stack, code and tenant context', () => {
        const exception = new HttpException(
          {
            code: 'NOT_ON_THE_LIST',
            message: 'Body detail',
            error: 'Custom Error',
            orderId: 'wo-1',
          },
          HttpStatus.BAD_GATEWAY,
        );
        withContext(
          { requestId: 'req-mask', tenantId: 'tenant-7', userId: 'user-7' },
          () => filter.catch(exception, mockHost),
        );

        expect(mockLoggerWarn).not.toHaveBeenCalled();
        expect(mockLoggerError).toHaveBeenCalledTimes(1);
        expect(mockLoggerError).toHaveBeenCalledWith(
          JSON.stringify({
            type: 'http_error',
            requestId: 'req-mask',
            statusCode: 502,
            errorName: 'HttpException',
            message: exception.message,
            code: 'NOT_ON_THE_LIST',
            tenantId: 'tenant-7',
            actorId: 'user-7',
          }),
          exception.stack,
        );
        expect(body()).toEqual({
          statusCode: 502,
          message: 'Something went wrong (ref: req-mask)',
          error: 'Custom Error',
          code: 'HTTP_502',
          requestId: 'req-mask',
        });
      });

      it('generates a request id and keeps tenant and actor out when there is no context', () => {
        const exception = new HttpException(
          'Boom',
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
        filter.catch(exception, mockHost);

        const logged = JSON.parse(mockLoggerError.mock.calls[0][0] as string);
        expect(logged).toMatchObject({
          type: 'http_error',
          statusCode: 500,
          errorName: 'HttpException',
          message: 'Boom',
        });
        expect(logged.requestId).toMatch(UUID_PATTERN);
        expect(logged).not.toHaveProperty('tenantId');
        expect(logged).not.toHaveProperty('actorId');
        expect(body()).toEqual({
          statusCode: 500,
          message: `Something went wrong (ref: ${logged.requestId})`,
          error: 'Internal Server Error',
          code: 'HTTP_500',
          requestId: logged.requestId,
        });
      });

      it('logs tenant and actor together with a generated request id when only the user is known', () => {
        const exception = new HttpException(
          'Boom',
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
        withContext({ tenantId: 'tenant-8', userId: 'user-8' }, () =>
          filter.catch(exception, mockHost),
        );

        const logged = JSON.parse(mockLoggerError.mock.calls[0][0] as string);
        expect(logged.requestId).toMatch(UUID_PATTERN);
        expect(logged).toMatchObject({
          type: 'http_error',
          statusCode: 500,
          errorName: 'HttpException',
          message: 'Boom',
          tenantId: 'tenant-8',
          actorId: 'user-8',
        });
      });

      it('warns without the stack and keeps code, message and details for a client-safe 5xx', () => {
        const exception = new ServiceUnavailableException({
          code: 'INVOICE_BRANDING_WRITER_DISABLED',
          message: 'Temporarily unavailable',
        });
        withContext(
          { requestId: 'req-safe', tenantId: 'tenant-9', userId: 'user-9' },
          () => filter.catch(exception, mockHost),
        );

        expect(mockLoggerError).not.toHaveBeenCalled();
        expect(mockLoggerWarn).toHaveBeenCalledTimes(1);
        expect(mockLoggerWarn).toHaveBeenCalledWith(
          JSON.stringify({
            type: 'http_error',
            requestId: 'req-safe',
            statusCode: 503,
            errorName: 'ServiceUnavailableException',
            message: exception.message,
            code: 'INVOICE_BRANDING_WRITER_DISABLED',
            tenantId: 'tenant-9',
            actorId: 'user-9',
          }),
        );
        expect(body()).toEqual({
          statusCode: 503,
          message: 'Temporarily unavailable',
          error: 'SERVICE_UNAVAILABLE',
          code: 'INVOICE_BRANDING_WRITER_DISABLED',
          requestId: 'req-safe',
        });
      });

      it('treats a generic allowlisted 5xx code as client-safe', () => {
        filter.catch(
          new HttpException(
            { code: 'HTTP_503', message: 'Upstream down' },
            HttpStatus.SERVICE_UNAVAILABLE,
          ),
          mockHost,
        );

        expect(mockLoggerError).not.toHaveBeenCalled();
        expect(mockLoggerWarn).toHaveBeenCalledTimes(1);
        expect(body()).toMatchObject({
          message: 'Upstream down',
          code: 'HTTP_503',
        });
      });
    });

    describe('Sentry capture', () => {
      it('does not capture a 4xx response', () => {
        filter.catch(new HttpException('Odd client error', 499), mockHost);
        filter.catch(new ConflictException('Plain conflict'), mockHost);

        expect(mockCaptureException).not.toHaveBeenCalled();
        expect(body()).not.toHaveProperty('eventId');
      });

      it('captures the exception itself on 500 and above and returns the event id', () => {
        mockCaptureException.mockReturnValue('evt-1');
        const exception = new HttpException(
          'Boom',
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
        filter.catch(exception, mockHost);

        expect(mockCaptureException).toHaveBeenCalledTimes(1);
        expect(mockCaptureException.mock.calls[0]?.[0]).toBe(exception);
        expect(body()).toMatchObject({ statusCode: 500, eventId: 'evt-1' });

        mockCaptureException.mockClear();
        const gatewayTimeout = new HttpException(
          'Slow',
          HttpStatus.GATEWAY_TIMEOUT,
        );
        filter.catch(gatewayTimeout, mockHost);
        expect(mockCaptureException.mock.calls.at(-1)?.[0]).toBe(
          gatewayTimeout,
        );
      });

      it('captures the original exception even when the response is masked in production', () => {
        process.env.NODE_ENV = 'production';
        mockCaptureException.mockReturnValue('evt-prod');
        const exception = new HttpException(
          'Secret detail',
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
        filter.catch(exception, mockHost);

        expect(mockCaptureException).toHaveBeenCalledTimes(1);
        expect(mockCaptureException.mock.calls[0]?.[0]).toBe(exception);
        expect(body()).toMatchObject({
          message: expect.stringMatching(/^Something went wrong \(ref: /),
          eventId: 'evt-prod',
        });
      });

      it('captures a client-safe 5xx too', () => {
        process.env.NODE_ENV = 'production';
        const exception = new ServiceUnavailableException({
          code: 'INVOICE_BRANDING_WRITER_DISABLED',
          message: 'Disabled',
        });
        filter.catch(exception, mockHost);

        expect(mockCaptureException.mock.calls[0]?.[0]).toBe(exception);
      });

      it('omits the event id when capture returns nothing or throws', () => {
        mockCaptureException.mockReturnValueOnce(undefined);
        filter.catch(
          new HttpException('Boom', HttpStatus.INTERNAL_SERVER_ERROR),
          mockHost,
        );
        expect(body()).not.toHaveProperty('eventId');

        mockJson.mockClear();
        mockCaptureException.mockReturnValueOnce('');
        filter.catch(
          new HttpException('Boom', HttpStatus.INTERNAL_SERVER_ERROR),
          mockHost,
        );
        expect(body()).not.toHaveProperty('eventId');

        mockJson.mockClear();
        mockCaptureException.mockImplementationOnce(() => {
          throw new Error('sentry down');
        });
        filter.catch(
          new HttpException('Boom', HttpStatus.INTERNAL_SERVER_ERROR),
          mockHost,
        );
        expect(mockStatus).toHaveBeenLastCalledWith(500);
        expect(body()).not.toHaveProperty('eventId');
      });
    });

    describe('PDF download cache headers', () => {
      const hostWith = (request: object, setHeader: jest.Mock) =>
        ({
          switchToHttp: () => ({
            getRequest: () => request,
            getResponse: () => ({
              status: mockStatus,
              setHeader,
              getHeader: mockGetHeader,
              headersSent: false,
            }),
          }),
        }) as unknown as ArgumentsHost;

      it('marks an error response for a GET pdf download as no-store', () => {
        const setHeader = jest.fn();
        filter.catch(
          new HttpException('Missing', HttpStatus.NOT_FOUND),
          hostWith({ method: 'GET', path: '/api/invoices/1/pdf' }, setHeader),
        );

        expect(setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
        expect(setHeader).toHaveBeenCalledWith('Pragma', 'no-cache');
        expect(mockStatus).toHaveBeenCalledWith(404);
      });

      it('leaves cache headers alone for other requests', () => {
        const setHeader = jest.fn();
        filter.catch(
          new HttpException('Missing', HttpStatus.NOT_FOUND),
          hostWith({ method: 'GET', path: '/api/invoices/1' }, setHeader),
        );

        expect(setHeader).not.toHaveBeenCalledWith(
          'Cache-Control',
          expect.anything(),
        );
        expect(setHeader).not.toHaveBeenCalledWith('Pragma', expect.anything());
      });
    });
  });
});
