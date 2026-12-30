# Operational Logging and Runtime Log Level Runbook

This runbook guides operators, platform administrators, and engineers on managing operational logging and dynamic log levels in Auto Core Platform.

---

## 1. Architectural Principles: Logging vs. Audit Tracing

Auto Core Platform maintains two strictly separated logging architectures (governed by ADR-0015):

| System | Storage | Audience | Purpose | Immutability / Retention |
|---|---|---|---|---|
| **Audit Tracing** | PostgreSQL `AuditLog` Table | Compliance, Accountants, Support, Users | Immutable business mutation history (before/after snapshots, actor, diff) | Append-only; zero ordinary API deletion; strictly tenant-isolated |
| **Operational Logging** | Stdout / NestJS Logger / Cloud Logging | Engineers, Operators, DevOps | Latency tracking, error diagnostics, WebSocket lifecycle, API telemetry | Ephemeral; retention managed by log sink (e.g. Cloud Logging) |

> [!IMPORTANT]
> **Strict Non-Interference:** Changing the operational log level (`LOG_LEVEL` or dynamic runtime overrides) **never** changes or disables database-level `AuditLog` capture. Audit tracing is always active for audited business operations.

---

## 2. Boot-Time Configuration

The boot-time operational log level is configured via the `LOG_LEVEL` environment variable:

```bash
LOG_LEVEL=log # Default: error | warn | log | debug | verbose
```

### Supported Levels

1. **`error`**: Unhandled errors, 500 server crashes, database connection failures.
2. **`warn`**: Recoverable issues, client 4xx errors, degraded states.
3. **`log`**: Standard operational events, HTTP request completion telemetry, server boot.
4. **`debug`**: In-depth operational diagnostics, WebSocket connection lifecycle events.
5. **`verbose`**: High-volume trace data.

### Production Safe Default

If `LOG_LEVEL` is undefined, empty, or invalid, the platform defaults safely to **`log`**. Production instances will **never** default to `debug` or `verbose`.

---

## 3. Dynamic Runtime Log Level Overrides

During incidents or active debugging sessions, platform administrators can raise or lower log verbosity dynamically without restarting application containers.

### Endpoints

#### 1. Inspect Current Log Level

```http
GET /api/admin/settings/log-level
Authorization: Bearer <SUPER_ADMIN_JWT>
```

**Response (200 OK):**
```json
{
  "currentLevel": "log",
  "defaultLevel": "log"
}
```

When an active override is in effect:
```json
{
  "currentLevel": "debug",
  "defaultLevel": "log",
  "override": {
    "level": "debug",
    "expiresAt": "2026-08-14T18:30:00.000Z",
    "updatedBy": "platform-admin-user-id",
    "updatedAt": "2026-08-14T18:00:00.000Z"
  }
}
```

#### 2. Apply Dynamic Override

```http
PATCH /api/admin/settings/log-level
Authorization: Bearer <SUPER_ADMIN_JWT>
Content-Type: application/json

{
  "level": "debug",
  "durationMinutes": 30
}
```

**Response (200 OK):** Returns the updated `LogLevelResponseDto`.

---

## 4. Governance & Safety Rules

1. **Platform Admin Authorization:**
   - Both `GET` and `PATCH` endpoints are protected with `@AllowPlatformAdmin()` and `SuperAdminGuard`.
   - Access requires `user.platformRole === 'SUPER_ADMIN'`. Tenant administrators cannot modify platform log levels.

2. **Mandatory Expiration for Verbose Modes:**
   - Overriding to `debug` or `verbose` requires an expiration TTL (default: 30 minutes, maximum: 1440 minutes / 24 hours).
   - Once `expiresAt` is reached, `LogLevelService` automatically clears the override and reverts to `defaultLevel`.

3. **Telemetry & Audit:**
   - Every change to the runtime log level emits a structured telemetry log (`type: 'log_level_changed'`) recording the previous level, new level, expiration timestamp, and actor ID.

4. **Zero Body / Secret Leakage:**
   - Request and response bodies are strictly excluded from standard request logs.
   - Passwords, authorization tokens, API keys, and session cookies are never logged.

---

## 5. Structured Log Formats

When investigating a failed `core-api` request, search the Cloud Logging project `auto-core-platform` for the `x-request-id`. A text search also finds JSON carried in a text payload. Compare the `http_request` route and duration with the `http_error` message, then look up the same `requestId` in the audit log. A Sentry `eventId` and a Cloud Tasks `taskId` identify different records.

```powershell
gcloud logging read 'SEARCH("550e8400-e29b-41d4-a716-446655440000")' --project=auto-core-platform --limit=20 --freshness=14d --format=json
```

All operational logs are emitted as structured JSON objects for indexing in platform sinks (GCP Cloud Logging / Datadog / Elasticsearch):

### HTTP Request Completion
```json
{
  "type": "http_request",
  "requestId": "550e8400-e29b-41d4-a716-446655440000",
  "method": "POST",
  "path": "/api/customers",
  "statusCode": 201,
  "durationMs": 42,
  "tenantId": "tenant-uuid",
  "actorId": "user-uuid",
  "ip": "192.168.1.1"
}
```

### HTTP Error Diagnostics
```json
{
  "type": "http_error",
  "requestId": "550e8400-e29b-41d4-a716-446655440000",
  "statusCode": 404,
  "errorName": "NotFoundException",
  "message": "Customer not found",
  "tenantId": "tenant-uuid",
  "actorId": "user-uuid"
}
```

### WebSocket Lifecycle Diagnostics
```json
{
  "type": "ws_connect",
  "socketId": "sock-xyz",
  "tenantId": "tenant-uuid",
  "userId": "user-uuid"
}
```

### Runtime Memory and Waiting Lines

`core-api` and the PDF worker write `runtime_start` once after the start and `runtime_metrics` at most once a minute while requests are open:

```json
{"type":"runtime_start","node":"v26.15.1","modulesLoadedMs":9000,"appCreatedMs":15000,"listeningMs":16000,"rssMb":480,"heapUsedMb":210,"externalMb":30,"heapLimitMb":1024,"containerLimitMb":2048}
{"type":"runtime_metrics","windowMs":60012,"activeMs":18340,"requests":143,"maxInFlight":7,"rssMb":512,"rssPeakSinceStartMb":620,"heapUsedPeakMb":301,"externalMb":44,"loopDelayP95Ms":3,"loopDelayMaxMs":145,"poolTotal":10,"poolIdle":0,"poolMaxWaiting":4,"imageSlotMaxWaiting":2}
```

The numbers are examples, not measurements.

- The start phases count from the process start. `containerLimitMb` of 0 or a huge number means that Node sees no container limit.
- `rssPeakSinceStartMb` covers the Node process only. HEIC conversion and Typst run in child processes; for the whole container use the Cloud Run metric `container/memory/utilizations`.
- `heapUsedPeakMb` includes memory that is not collected yet, so it is an upper bound. Set a heap limit only from values under real traffic.
- `poolMaxWaiting` above 0 means requests waited for a database connection (pool of 10).
- `imageSlotMaxWaiting` counts HEIC conversions and photos above 8 megapixels that waited for the one image slot.
- Only time with open HTTP requests is sampled, because Cloud Run throttles the CPU otherwise. Socket.IO connections do not count. The last window of an instance is lost.

```powershell
gcloud logging read 'textPayload:"runtime_metrics" OR textPayload:"runtime_start"' --project=auto-core-platform-vande --freshness=1d --format='value(timestamp,textPayload)'
```
