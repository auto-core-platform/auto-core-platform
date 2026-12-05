import { writeFileSync } from 'node:fs';
import { WEB_PERMISSION_FIXTURE_FILES } from '../src/permissions/web-permission-fixture-files.js';

for (const [path, content] of Object.entries(WEB_PERMISSION_FIXTURE_FILES())) {
  writeFileSync(path, content);
}
