import {
  ADMINS,
  ADMINS_ACCOUNTING,
  ADMINS_DEMO,
  BACK_OFFICE,
  BACK_OFFICE_ACCOUNTING,
  BACK_OFFICE_DEMO,
  BACK_OFFICE_TECH,
  EVERY_ROLE,
  op,
} from './operation-helpers.js';
import type { OperationTable } from './operation-types.js';

export const PEOPLE_OPERATIONS: OperationTable = {
  // AUT-4521: tasks and callbacks for colleagues, for everyone who works in the back office.
  'StaffTaskController.mine': op('task.read', BACK_OFFICE_ACCOUNTING, 'site'),
  'StaffTaskController.assignees': op(
    'task.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  'StaffTaskController.notices': op(
    'task.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  'StaffTaskController.markNoticesRead': op(
    'task.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  'StaffTaskController.listForRecord': op(
    'task.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  'StaffTaskController.create': op(
    'task.create',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  'StaffTaskController.take': op('task.update', BACK_OFFICE_ACCOUNTING, 'site'),
  'StaffTaskController.recordResult': op(
    'task.update',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  'StaffTaskController.assign': op(
    'task.update',
    BACK_OFFICE_ACCOUNTING,
    'site',
  ),
  // AUT-3057 (decision 2026-12-20): SALES sees of a colleague only name, role and attendance. The list stays
  // open to it; the service blanks every other field without `employee.details.read`. Writes are OWNER/ADMIN.
  'EmployeeController.findAll': op('employee.read', BACK_OFFICE_DEMO, 'tenant'),
  'EmployeeController.findOne': op('employee.read', BACK_OFFICE_DEMO, 'tenant'),
  'EmployeeController.openOrders': op(
    'employee.details.read',
    ADMINS_DEMO,
    'tenant',
  ),
  'EmployeeProductivityController.get': op(
    'employee.details.read',
    ADMINS_DEMO,
    'tenant',
  ),
  'EmployeeProductivityController.set': op('employee.update', ADMINS, 'tenant'),
  'EmployeeController.create': op('employee.create', ADMINS, 'tenant'),
  'EmployeeController.update': op('employee.update', ADMINS, 'tenant'),
  'EmployeeController.remove': op('employee.delete', ADMINS, 'tenant', [
    'business_state',
  ]),
  'InspectorEvidenceController.list': op(
    'inspector_evidence.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'InspectorEvidenceController.assess': op(
    'inspector_evidence.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'InspectorEvidenceController.create': op(
    'inspector_evidence.create',
    BACK_OFFICE,
    'tenant',
  ),
  'InspectorEvidenceController.review': op(
    'inspector_evidence.review',
    BACK_OFFICE,
    'tenant',
    ['business_state'],
  ),
  'HrController.me': op('hr.self.read', EVERY_ROLE, 'self', [
    'employee_identity',
    'own_record',
  ]),
  'HrController.clock': op('hr.self.clock.read', EVERY_ROLE, 'self', [
    'employee_identity',
    'own_record',
  ]),
  'HrController.myAttendance': op('hr.self.clock.read', EVERY_ROLE, 'self', [
    'employee_identity',
    'own_record',
  ]),
  'HrController.myAttendanceDayTotals': op(
    'hr.self.clock.read',
    EVERY_ROLE,
    'self',
    ['employee_identity', 'own_record'],
  ),
  'HrController.punch': op('hr.self.clock.punch', BACK_OFFICE_TECH, 'self', [
    'employee_identity',
    'own_record',
  ]),
  'HrAttendanceRulesController.getRules': op(
    'hr.attendance.read',
    ADMINS,
    'tenant',
  ),
  'HrAttendanceRulesController.updateRules': op(
    'hr.attendance.punch',
    ADMINS,
    'tenant',
  ),
  'HrAttendanceRulesController.getHints': op(
    'hr.attendance.report.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'HrAttendanceRulesController.getMyHints': op(
    'hr.self.clock.read',
    EVERY_ROLE,
    'self',
    ['employee_identity', 'own_record'],
  ),
  'HrController.myAttendanceEntries': op(
    'hr.self.clock.read',
    EVERY_ROLE,
    'self',
    ['employee_identity', 'own_record'],
  ),
  'HrController.myAttendanceRequests': op(
    'hr.self.clock.read',
    EVERY_ROLE,
    'self',
    ['employee_identity', 'own_record'],
  ),
  'HrController.createAttendanceRequest': op(
    'hr.self.clock.punch',
    BACK_OFFICE_TECH,
    'self',
    ['employee_identity', 'own_record'],
  ),
  'HrController.pendingAttendanceRequests': op(
    'hr.attendance.read',
    ADMINS,
    'tenant',
  ),
  'HrController.approveAttendanceRequest': op(
    'hr.attendance.punch',
    ADMINS,
    'tenant',
    ['business_state'],
  ),
  'HrController.rejectAttendanceRequest': op(
    'hr.attendance.punch',
    ADMINS,
    'tenant',
    ['business_state'],
  ),
  // Month report and CSV for payroll: ACCOUNTING reads them, but no other attendance route (AUT-3018).
  'HrController.getAttendance': op(
    'hr.attendance.report.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'HrController.attendanceDayTotals': op(
    'hr.attendance.report.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'HrController.attendanceReportContext': op(
    'hr.attendance.report.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'HrController.attendanceCalendarDays': op(
    'hr.attendance.report.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'HrController.attendanceHomeSites': op(
    'hr.attendance.report.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'HrController.attendanceSummary': op('hr.attendance.read', ADMINS, 'tenant'),
  'HrController.employeeClock': op('hr.attendance.read', ADMINS, 'tenant'),
  'HrController.punchEmployee': op('hr.attendance.punch', ADMINS, 'tenant'),
  'HrController.createBreak': op('hr.attendance.punch', ADMINS, 'tenant'),
  'HrController.createShift': op('hr.attendance.punch', ADMINS, 'tenant'),
  'HrController.cancelAttendance': op('hr.attendance.punch', ADMINS, 'tenant'),
  'HrController.correctAttendance': op('hr.attendance.punch', ADMINS, 'tenant'),
  'HrController.confirmAttendanceReview': op(
    'hr.attendance.punch',
    ADMINS,
    'tenant',
  ),
  'HrController.getMyLeave': op('hr.self.leave.read', EVERY_ROLE, 'self', [
    'employee_identity',
    'own_record',
  ]),
  'HrController.listMyLeaveNotices': op(
    'hr.self.leave.read',
    EVERY_ROLE,
    'self',
    ['employee_identity', 'own_record'],
  ),
  'HrController.markMyLeaveNoticeRead': op(
    'hr.self.leave.read',
    [...BACK_OFFICE_TECH, 'ACCOUNTING'],
    'self',
    ['employee_identity', 'own_record'],
  ),
  'HrController.createMyLeave': op(
    'hr.self.leave.create',
    BACK_OFFICE_TECH,
    'self',
    ['employee_identity', 'own_record'],
  ),
  'HrController.previewLeave': op(
    'hr.self.leave.create',
    BACK_OFFICE_TECH,
    'self',
    ['employee_identity', 'own_record'],
  ),
  'HrController.listLeavePlannedOrders': op(
    'hr.self.leave.create',
    BACK_OFFICE_TECH,
    'self',
    ['employee_identity', 'own_record'],
  ),
  'HrController.createEmployeeLeave': op('hr.leave.create', ADMINS, 'tenant'),
  'HrController.createSickInterruption': op(
    'hr.leave.create',
    ADMINS,
    'tenant',
  ),
  'HrController.undoSickInterruption': op('hr.leave.create', ADMINS, 'tenant'),
  'HrController.cancelLeave': op(
    'hr.leave.cancel',
    BACK_OFFICE_TECH,
    'tenant',
    ['employee_identity', 'own_record', 'business_state'],
  ),
  'HrController.listTeamLeave': op(
    'hr.leave.read',
    BACK_OFFICE_DEMO,
    'tenant',
    ['employee_identity', 'own_record'],
  ),
  'HrController.getLeaveSettings': op(
    'hr.leave.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'HrController.updateLeaveSettings': op(
    'hr.leave.settings.update',
    ADMINS,
    'tenant',
  ),
  'HrController.listPendingLeave': op('hr.leave.decide', ADMINS, 'tenant'),
  'HrController.listManagerLeaveNotices': op(
    'hr.leave.decide',
    ADMINS,
    'tenant',
  ),
  'HrController.markManagerLeaveNoticeRead': op(
    'hr.leave.decide',
    ADMINS,
    'tenant',
  ),
  'HrController.approveLeave': op('hr.leave.decide', ADMINS, 'tenant', [
    'business_state',
  ]),
  'HrController.rejectLeave': op('hr.leave.decide', ADMINS, 'tenant', [
    'business_state',
  ]),
  'HrController.updateLeave': op('hr.leave.update', ADMINS, 'tenant', [
    'business_state',
  ]),
  'HrController.patchLeaveBalance': op(
    'hr.leave_balance.update',
    ADMINS,
    'tenant',
  ),
  'HrLeaveYearEndController.getLeaveYearEnd': op(
    'hr.leave_balance.update',
    ADMINS,
    'tenant',
  ),
  'HrLeaveYearEndController.applyLeaveCarryover': op(
    'hr.leave_balance.update',
    ADMINS,
    'tenant',
  ),
  'HrLeaveYearEndController.sendLeaveReminder': op(
    'hr.leave_balance.update',
    ADMINS,
    'tenant',
  ),
  'HrLeaveYearEndController.forfeitLeave': op(
    'hr.leave_balance.update',
    ADMINS,
    'tenant',
    ['business_state'],
  ),
  'HrLeaveYearEndController.revertLeaveForfeiture': op(
    'hr.leave_balance.update',
    ADMINS,
    'tenant',
    ['business_state'],
  ),
  'HrController.getWorkSchedule': op('hr.schedule.read', ADMINS, 'site'),
  'HrController.createWorkSchedule': op('hr.schedule.create', ADMINS, 'site'),
  'HrController.previewWorkScheduleLeave': op(
    'hr.schedule.create',
    ADMINS,
    'site',
  ),
  'HrController.updateWorkSchedule': op('hr.schedule.update', ADMINS, 'site'),
  // Deleting a planned version changes the schedule like an update does (AUT-3042).
  'HrController.deleteWorkSchedule': op('hr.schedule.update', ADMINS, 'site'),
  // The employee detail lists accounts to link: the same holders as linking itself.
  'TenantMemberController.findAll': op('employee.update', ADMINS, 'tenant'),
  'TenantMemberController.invite': op('member.invite', ADMINS, 'tenant'),
  'TenantMemberController.resendInvite': op('member.invite', ADMINS, 'tenant'),
  'TenantMemberController.update': op('member.update', ADMINS, 'tenant'),
  'TenantMemberController.getSites': op('member.read', ADMINS, 'tenant'),
  'TenantMemberController.setSites': op('member.update', ADMINS, 'tenant'),
  'TenantMemberController.remove': op('member.update', ADMINS, 'tenant'),
  // ADR-0034 §4: the services also require OWNER or the protected ADMIN role, never DEMO.
  'TenantMemberRoleController.findRoles': op(
    'member.roles.manage',
    ADMINS,
    'tenant',
  ),
  'TenantMemberRoleController.replaceRoles': op(
    'member.roles.manage',
    ADMINS,
    'tenant',
  ),
  'TenantMemberRoleController.previewRoles': op(
    'member.roles.manage',
    ADMINS,
    'tenant',
  ),
  'TenantRoleController.findAll': op('role.manage', ADMINS, 'tenant'),
  'TenantRoleController.findTemplates': op('role.manage', ADMINS, 'tenant'),
  'TenantRoleController.findMembers': op('role.manage', ADMINS, 'tenant'),
  'TenantRoleController.create': op('role.manage', ADMINS, 'tenant'),
  'TenantRoleController.update': op('role.manage', ADMINS, 'tenant'),
  'TenantRoleController.archive': op('role.manage', ADMINS, 'tenant'),
};
