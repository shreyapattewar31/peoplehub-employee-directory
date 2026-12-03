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
  admin: 'Full access to every area, including team access and system exports.',
  director: 'Oversees people operations and approvals; cannot change settings or manage accounts.',
  manager: 'Reads the directory and workforce, approves leave, and chats with employees.',
  hr: 'Manages employee records, reviews onboarding, approves leave, and reads the activity log.',
  assistant: 'Read-only support across the directory, workforce, and onboarding.',
  user: 'Personal attendance, leave, and chat dashboard.',
};

export function isStaffRole(role) {
  return STAFF_ROLES.includes(role);
}

export function roleLabel(role) {
  return ROLE_LABELS[role] || ROLE_LABELS.user;
}

export function can(user, permission) {
  return Array.isArray(user?.permissions) && user.permissions.includes(permission);
}