export const ROLES = ['admin', 'director', 'manager', 'hr', 'assistant', 'user'];

export const STAFF_ROLES = ['admin', 'director', 'manager', 'hr', 'assistant'];

export const ROLE_LABELS = {
  admin: 'Administrator',
  director: 'Director / VP',
  manager: 'Team Lead / Manager',
  hr: 'HR',
  assistant: 'Assistant',
  user: 'Employee',
};

export const ROLE_DESCRIPTIONS = {
  admin: 'Full control of the directory, workforce, settings, backups, and team access.',
  director: 'Executive oversight of every operational area and exports, without changing settings or team access.',
  manager: 'Leads a team: reviews workforce and onboarding, chats with employees, and reads settings.',
  hr: 'Manages employee records, onboarding approval, leave decisions, and the audit trail.',
  assistant: 'Read-only support across the directory, workforce, and onboarding.',
  user: 'Employee self-service portal for attendance, leave, and chat.',
};

export const PERMISSIONS = [
  { id: 'directory:read', label: 'View employees', group: 'Directory', description: 'Browse employee records, departments, and photos.' },
  { id: 'directory:create', label: 'Create employees', group: 'Directory', description: 'Add new employee records.' },
  { id: 'directory:update', label: 'Edit employees', group: 'Directory', description: 'Update employee details and upload or remove photos.' },
  { id: 'directory:delete', label: 'Delete employees', group: 'Directory', description: 'Remove employee records from the directory.' },
  { id: 'attendance:read', label: 'View attendance', group: 'Attendance', description: 'See punch times, working hours, and captured geotags.' },
  { id: 'attendance:manage', label: 'Manage punches', group: 'Attendance', description: 'Delete incorrect punch-in or punch-out records.' },
  { id: 'leave:read', label: 'View leave requests', group: 'Leave', description: 'Browse employee time-off requests and decisions.' },
  { id: 'leave:approve', label: 'Approve / reject leave', group: 'Leave', description: 'Decide pending employee leave requests.' },
  { id: 'leave:delete', label: 'Delete leave requests', group: 'Leave', description: 'Permanently remove leave requests.' },
  { id: 'onboarding:read', label: 'View onboarding', group: 'Onboarding', description: 'Review submitted applications and documents.' },
  { id: 'onboarding:verify', label: 'Verify documents', group: 'Onboarding', description: 'Mark onboarding documents verified or rejected.' },
  { id: 'onboarding:approve', label: 'Approve onboarding', group: 'Onboarding', description: 'Decide applications, issue activation links, and manage the onboarding form link.' },
  { id: 'chat:read', label: 'Read chat', group: 'Communication', description: 'Read employee conversation threads.' },
  { id: 'chat:write', label: 'Send chat', group: 'Communication', description: 'Reply to employees in chat.' },
  { id: 'audit:read', label: 'View activity log', group: 'Administration', description: 'Read the audit trail of account and data actions.' },
  { id: 'settings:read', label: 'View settings', group: 'Administration', description: 'See display preferences and integration status.' },
  { id: 'settings:write', label: 'Change settings', group: 'Administration', description: 'Save display preferences and send configuration test emails.' },
  { id: 'system:export', label: 'Export & logs', group: 'Administration', description: 'Download backups and read system logs.' },
  { id: 'users:manage', label: 'Manage team access', group: 'Administration', description: 'Create staff accounts, assign roles, and edit role permissions.' },
];

export const PERMISSION_IDS = PERMISSIONS.map((permission) => permission.id);

const ALL_PERMISSIONS = [...PERMISSION_IDS];

export const ROLE_PERMISSIONS = {
  admin: ALL_PERMISSIONS,
  director: ALL_PERMISSIONS.filter((id) => id !== 'settings:write' && id !== 'users:manage'),
  manager: [
    'directory:read',
    'attendance:read',
    'leave:read',
    'leave:approve',
    'onboarding:read',
    'chat:read',
    'chat:write',
    'settings:read',
  ],
  hr: [
    'directory:read',
    'directory:create',
    'directory:update',
    'directory:delete',
    'attendance:read',
    'leave:read',
    'leave:approve',
    'onboarding:read',
    'onboarding:verify',
    'onboarding:approve',
    'chat:read',
    'chat:write',
    'audit:read',
    'settings:read',
  ],
  assistant: [
    'directory:read',
    'attendance:read',
    'leave:read',
    'onboarding:read',
    'chat:read',
    'settings:read',
  ],
  user: [],
};

export function normalizeRole(role) {
  return typeof role === 'string' && ROLES.includes(role) ? role : 'user';
}

export function isValidRole(role) {
  return typeof role === 'string' && ROLES.includes(role);
}

export function isStaff(role) {
  return STAFF_ROLES.includes(role);
}

export function permissionsForRole(role) {
  return [...(ROLE_PERMISSIONS[normalizeRole(role)] || [])];
}

export function hasPermission(role, ...permissions) {
  const granted = ROLE_PERMISSIONS[normalizeRole(role)] || [];
  return permissions.every((permission) => granted.includes(permission));
}

export function roleCatalog() {
  return STAFF_ROLES.map((role) => ({
    role,
    label: ROLE_LABELS[role],
    description: ROLE_DESCRIPTIONS[role],
    permissions: permissionsForRole(role),
  }));
}