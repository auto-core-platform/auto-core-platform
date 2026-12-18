import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { SessionLineageGate } from './session-lineage-gate.service.js';
import { EndedSessionLineageService } from './ended-session-lineage.service.js';
import { ScopeContextEchoInterceptor } from './scope-context-echo.interceptor.js';
import { ScopeContextResponseHeadersInterceptor } from './scope-context-response-headers.interceptor.js';
import {
  FirebaseScopeContextIdpAdapter,
  SCOPE_CONTEXT_IDP_PORT,
  selectScopeContextIdpAdapter,
  TestScopeContextIdpAdapter,
} from './scope-context-idp.port.js';
import { ScopeContextLogoutService } from './scope-context-logout.service.js';
import { ScopeContextService } from './scope-context.service.js';
import { ScopeContextSnapshotService } from './scope-context-snapshot.service.js';

@Module({
  imports: [JwtModule.register({})],
  providers: [
    ScopeContextService,
    ScopeContextSnapshotService,
    ScopeContextLogoutService,
    EndedSessionLineageService,
    SessionLineageGate,
    ScopeContextEchoInterceptor,
    ScopeContextResponseHeadersInterceptor,
    FirebaseScopeContextIdpAdapter,
    TestScopeContextIdpAdapter,
    {
      provide: SCOPE_CONTEXT_IDP_PORT,
      useFactory: (jwtService: JwtService) =>
        selectScopeContextIdpAdapter(process.env.NODE_ENV, jwtService),
      inject: [JwtService],
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ScopeContextEchoInterceptor,
    },
  ],
  exports: [
    ScopeContextService,
    ScopeContextLogoutService,
    ScopeContextSnapshotService,
    SessionLineageGate,
  ],
})
export class ScopeContextModule {}
