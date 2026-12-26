import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  ParseEnumPipe,
  Post,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiParam,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  CreateEInvoiceDeliveryDto,
  EInvoiceDeliveryAcceptedDto,
  EInvoiceStatusDto,
} from './dto/e-invoice-document.dto.js';
import {
  EInvoiceArchiveReader,
  type EInvoiceFile,
  type EInvoiceParent,
} from './e-invoice-archive.reader.js';
import { EInvoiceDeliveryService } from './e-invoice-delivery.service.js';
import { EInvoiceStatusService } from './e-invoice-status.service.js';

const KINDS = { xml: 'XML', hybrid: 'HYBRID' } as const;
type KindParam = keyof typeof KINDS;

const kindPipe = new ParseEnumPipe({ xml: 'xml', hybrid: 'hybrid' });
const BINARY = { schema: { type: 'string', format: 'binary' } } as const;

const toFile = ({ filename, contentType, body }: EInvoiceFile) =>
  new StreamableFile(body, {
    type: contentType,
    disposition: `attachment; filename="${filename}"`,
    length: body.length,
  });

/** Download and delivery of archived e-invoices (AUT-4300), one controller per document type. */
abstract class EInvoiceDocumentRoutes {
  constructor(
    private readonly archive: EInvoiceArchiveReader,
    private readonly statuses: EInvoiceStatusService,
    private readonly deliveries: EInvoiceDeliveryService,
  ) {}

  protected status(parent: EInvoiceParent) {
    return this.statuses.get(parent);
  }

  protected async file(parent: EInvoiceParent, kind: KindParam) {
    return toFile(await this.archive.download(parent, KINDS[kind]));
  }

  protected send(
    parent: EInvoiceParent,
    key: string | undefined,
    dto: CreateEInvoiceDeliveryDto,
  ) {
    return this.deliveries.request(parent, key, dto.recipient_customer_id);
  }
}

@ApiTags('e-invoicing')
@UseGuards(PermissionGuard)
@Controller('invoices/:id/e-invoice')
export class InvoiceEInvoiceController extends EInvoiceDocumentRoutes {
  constructor(
    archive: EInvoiceArchiveReader,
    statuses: EInvoiceStatusService,
    deliveries: EInvoiceDeliveryService,
  ) {
    super(archive, statuses, deliveries);
  }

  @Get()
  @ApiOkResponse({ type: EInvoiceStatusDto })
  getStatus(@Param('id', ResourceIdPipe) id: string) {
    return this.status({ invoiceId: id });
  }

  @Get('artifacts/:kind')
  @Header('Cache-Control', 'private, no-store')
  @ApiParam({ name: 'kind', enum: Object.keys(KINDS) })
  @ApiProduces('application/xml', 'application/pdf')
  @ApiOkResponse(BINARY)
  getArtifact(
    @Param('id', ResourceIdPipe) id: string,
    @Param('kind', kindPipe) kind: KindParam,
  ) {
    return this.file({ invoiceId: id }, kind);
  }

  @Post('deliveries')
  @HttpCode(202)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiAcceptedResponse({ type: EInvoiceDeliveryAcceptedDto })
  createDelivery(
    @Param('id', ResourceIdPipe) id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CreateEInvoiceDeliveryDto,
  ) {
    return this.send({ invoiceId: id }, key, dto);
  }
}

@ApiTags('e-invoicing')
@UseGuards(PermissionGuard)
@Controller('credit-notes/:id/e-invoice')
export class CreditNoteEInvoiceController extends EInvoiceDocumentRoutes {
  constructor(
    archive: EInvoiceArchiveReader,
    statuses: EInvoiceStatusService,
    deliveries: EInvoiceDeliveryService,
  ) {
    super(archive, statuses, deliveries);
  }

  @Get()
  @ApiOkResponse({ type: EInvoiceStatusDto })
  getStatus(@Param('id', ResourceIdPipe) id: string) {
    return this.status({ creditNoteId: id });
  }

  @Get('artifacts/:kind')
  @Header('Cache-Control', 'private, no-store')
  @ApiParam({ name: 'kind', enum: Object.keys(KINDS) })
  @ApiProduces('application/xml', 'application/pdf')
  @ApiOkResponse(BINARY)
  getArtifact(
    @Param('id', ResourceIdPipe) id: string,
    @Param('kind', kindPipe) kind: KindParam,
  ) {
    return this.file({ creditNoteId: id }, kind);
  }

  @Post('deliveries')
  @HttpCode(202)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiAcceptedResponse({ type: EInvoiceDeliveryAcceptedDto })
  createDelivery(
    @Param('id', ResourceIdPipe) id: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CreateEInvoiceDeliveryDto,
  ) {
    return this.send({ creditNoteId: id }, key, dto);
  }
}
