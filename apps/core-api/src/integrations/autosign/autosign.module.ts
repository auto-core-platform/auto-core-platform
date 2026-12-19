import { Module } from '@nestjs/common';
import { AutosignAdapter } from './autosign.adapter.js';
import {
  defaultOutboundNetwork,
  OUTBOUND_NETWORK,
} from '../../common/net/outbound-network.js';
import { SIGNATURE_PROVIDER } from '../../signature/signature-provider.port.js';

@Module({
  providers: [
    { provide: OUTBOUND_NETWORK, useValue: defaultOutboundNetwork },
    AutosignAdapter,
    { provide: SIGNATURE_PROVIDER, useExisting: AutosignAdapter },
  ],
  exports: [SIGNATURE_PROVIDER],
})
export class AutosignModule {}
