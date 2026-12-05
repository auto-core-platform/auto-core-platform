# Self-hosting: storage driver

First slice of AUT-546 (on-prem capability). Remaining slices (OIDC auth, Postgres job queue, reverse-proxy web bundle, full-stack compose, backup/update docs) are separate tickets.

## Storage driver

Object storage is selected by environment variable. GCS stays the default; existing deployments need no change.

| Variable | Values | Notes |
| --- | --- | --- |
| `STORAGE_DRIVER` | `gcs` (default), `local` | Unknown values fail at startup. |
| `STORAGE_LOCAL_ROOT` | absolute path | Required for `local`. Objects live at `<root>/<bucket>/<key>`. Mount a persistent volume and include it in backups. |

Bucket variables (for example `REGISTRATION_INTAKE_BUCKET`) are still read; with `local` they name a sub-directory.

Currently routed through the port: registration intake page bytes. Other storage consumers (PDF archive, media, imports, document branding) still use GCS directly and move over in follow-up tickets.
