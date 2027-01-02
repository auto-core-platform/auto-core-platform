import { fileURLToPath } from 'node:url';
import {
  renderWebPermissionIds,
  renderWebPermissionLabels,
  renderWebRolePermissions,
} from './web-permission-fixtures.js';

const ACCESS_DIR = fileURLToPath(
  new URL('../../../core-web/src/access/', import.meta.url),
);

/** Absolute path of each generated core-web file and its expected content. */
export function WEB_PERMISSION_FIXTURE_FILES(): Record<string, string> {
  return {
    [`${ACCESS_DIR}permission-ids.generated.ts`]: renderWebPermissionIds(),
    [`${ACCESS_DIR}role-permissions.generated.json`]:
      renderWebRolePermissions(),
    [`${ACCESS_DIR}permission-labels.generated.json`]:
      renderWebPermissionLabels(),
  };
}
