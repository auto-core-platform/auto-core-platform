import { Injectable } from '@nestjs/common';
import type { AutosignConnection } from '@prisma/client';
import {
  decryptSecretEnvelope,
  resolveSecretKek,
  secretEnvelopeContext,
} from '../common/crypto/secret-envelope.js';
import type { SignatureProviderConnection } from './signature-provider.port.js';

/** No key-encryption key configured: nothing can be decrypted, so every provider call fails closed. */
export class SignatureSecretsUnavailableError extends Error {
  constructor() {
    super('SECRET_ENCRYPTION_UNAVAILABLE');
    this.name = 'SignatureSecretsUnavailableError';
  }
}

export const AUTOSIGN_CONNECTION_SECRET_CONTEXT = 'autosign-connection';
export const SIGNING_URL_SECRET_CONTEXT = 'autosign-signing-url';

/** Decrypts a connection's API key per call. A missing KEK fails closed (ADR-0049 §2). */
@Injectable()
export class SignatureConnectionCredentials {
  resolve(
    connection: Pick<
      AutosignConnection,
      'id' | 'tenant_id' | 'base_url' | 'api_user_id' | 'api_key_envelope'
    >,
  ): SignatureProviderConnection {
    const kek = this.requireKek();
    return {
      baseUrl: connection.base_url,
      userId: connection.api_user_id,
      apiKey: decryptSecretEnvelope(
        connection.api_key_envelope,
        secretEnvelopeContext(
          AUTOSIGN_CONNECTION_SECRET_CONTEXT,
          connection.tenant_id,
          connection.id,
        ),
        kek,
      ),
    };
  }

  requireKek(): Buffer {
    const kek = resolveSecretKek();
    if (!kek) {
      throw new SignatureSecretsUnavailableError();
    }
    return kek;
  }
}
