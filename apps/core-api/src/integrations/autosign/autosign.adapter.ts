import { Inject, Injectable } from '@nestjs/common';
import {
  ACKNOWLEDGEMENT_STATUS,
  toFolderBody,
  type AcknowledgementRequestBody,
} from './autosign-contract.js';
import { AutosignHttpClient } from './autosign-http-client.js';
import {
  parseClients,
  parseCreated,
  parseObservation,
  parseObservations,
} from './autosign-response.js';
import {
  OUTBOUND_NETWORK,
  type OutboundHttpNetwork,
} from '../../common/net/outbound-network.js';
import type {
  AcknowledgementOutcome,
  CreatedSignatureFolder,
  SignatureClient,
  SignatureFolderInput,
  SignatureFolderObservation,
  SignatureProviderConnection,
  SignatureProviderPort,
} from '../../signature/signature-provider.port.js';

const folderPath = (id: string) =>
  `/api/signature-folders/${encodeURIComponent(id)}`;

/** autosign API v1 behind the provider-neutral port. Stateless; no business rules (ADR-0049 §1, §8.2). */
@Injectable()
export class AutosignAdapter implements SignatureProviderPort {
  private readonly client: AutosignHttpClient;

  constructor(@Inject(OUTBOUND_NETWORK) network: OutboundHttpNetwork) {
    this.client = new AutosignHttpClient(network);
  }

  async createRequest(
    connection: SignatureProviderConnection,
    folder: SignatureFolderInput,
  ): Promise<CreatedSignatureFolder> {
    const body = await this.client.call(connection, {
      operation: 'createRequest',
      method: 'PUT',
      path: folderPath(folder.folderId),
      body: toFolderBody(folder),
      transfer: true,
    });
    return parseCreated(body);
  }

  async pushToClient(
    connection: SignatureProviderConnection,
    clientId: string,
    folder: SignatureFolderInput,
  ): Promise<void> {
    await this.client.call(connection, {
      operation: 'pushToClient',
      method: 'PUT',
      path: `/api/clients/${encodeURIComponent(clientId)}/signature-folders/${encodeURIComponent(folder.folderId)}`,
      body: toFolderBody(folder),
      transfer: true,
    });
  }

  async listClients(
    connection: SignatureProviderConnection,
  ): Promise<SignatureClient[]> {
    return parseClients(
      await this.client.call(connection, {
        operation: 'listClients',
        method: 'GET',
        path: '/api/clients',
      }),
    );
  }

  async fetchStatus(
    connection: SignatureProviderConnection,
    folderId: string,
  ): Promise<SignatureFolderObservation> {
    return parseObservation(
      await this.client.call(connection, {
        operation: 'fetchStatus',
        method: 'GET',
        path: `/api/signature-folder-info/${encodeURIComponent(folderId)}`,
      }),
    );
  }

  async listPendingAcknowledgement(
    connection: SignatureProviderConnection,
  ): Promise<SignatureFolderObservation[]> {
    return parseObservations(
      await this.client.call(connection, {
        operation: 'listPending',
        method: 'GET',
        path: '/api/signature-folder-infos',
        query: 'acknowledgement-pending=true',
      }),
    );
  }

  downloadSignedDocument(
    connection: SignatureProviderConnection,
    folderId: string,
    versionId?: string,
  ): Promise<Buffer> {
    return this.client.call(connection, {
      operation: 'download',
      method: 'GET',
      path:
        versionId === undefined
          ? `${folderPath(folderId)}/signed-document`
          : `${folderPath(folderId)}/version/${encodeURIComponent(versionId)}/signed-document`,
      transfer: true,
      binaryResponse: true,
    });
  }

  async acknowledge(
    connection: SignatureProviderConnection,
    folderId: string,
    outcome: AcknowledgementOutcome,
    message?: string,
  ): Promise<void> {
    const body: AcknowledgementRequestBody = {
      status: ACKNOWLEDGEMENT_STATUS[outcome],
      ...(message === undefined ? {} : { message }),
    };
    await this.client.call(connection, {
      operation: 'acknowledge',
      method: 'POST',
      path: `${folderPath(folderId)}/acknowledgements`,
      body,
    });
  }
}
