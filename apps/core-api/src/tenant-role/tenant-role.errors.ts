import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';

const conflict = (code: string, message: string, params: object = {}) =>
  new ConflictException({ code, message, ...params });

export const roleNotFound = () =>
  new NotFoundException({
    code: 'RESOURCE_NOT_FOUND',
    message: 'Role, member or site not found.',
  });

export const roleVersionConflict = () =>
  conflict(
    'TENANT_ROLE_VERSION_CONFLICT',
    'The role was changed in the meantime. Reload and try again.',
  );

export const memberRolesConflict = () =>
  conflict(
    'TENANT_MEMBER_ROLES_CONFLICT',
    'The member was changed in the meantime. Reload and try again.',
  );

export const roleArchived = () =>
  conflict('TENANT_ROLE_ARCHIVED', 'The role is archived.');

export const roleInUse = (memberCount: number) =>
  conflict('TENANT_ROLE_IN_USE', 'The role is still assigned to members.', {
    memberCount,
  });

export const roleNameTaken = () =>
  conflict('TENANT_ROLE_NAME_TAKEN', 'A role with this name already exists.');

export const roleProtected = () =>
  new ForbiddenException({
    code: 'TENANT_ROLE_PROTECTED',
    message: 'System roles cannot be changed.',
  });

export const permissionNotHeld = (missingPermissionIds: readonly string[]) =>
  new ForbiddenException({
    code: 'TENANT_ROLE_PERMISSION_NOT_HELD',
    message: 'You can only grant permissions that you hold yourself.',
    missingPermissionIds,
  });

export const unknownPermission = () =>
  new UnprocessableEntityException({
    code: 'TENANT_ROLE_UNKNOWN_PERMISSION',
    message: 'The list contains an unknown permission.',
  });

export const siteOnlyRoles = () =>
  new UnprocessableEntityException({
    code: 'TENANT_MEMBER_ROLES_SITE_ONLY',
    message: 'A role for one site needs a system role for all sites too.',
  });
