// E2E only: specs that write `tenant_members.role` directly get the matching role assignments and flags (AUT-869).
import { beforeAll } from '@jest/globals';
import { installMemberRoleMirror } from './support/e2e-member-role-mirror.js';

beforeAll(installMemberRoleMirror);
