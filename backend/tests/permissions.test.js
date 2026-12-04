import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PERMISSION_IDS,
  ROLE_PERMISSIONS,
  STAFF_ROLES,
  hasPermission,
  isStaff,
  normalizeRole,
  permissionsForRole,
  roleCatalog,
} from '../src/permissions.js';

test('every staff role is recognized and employees are not staff', () => {
  for (const role of STAFF_ROLES) {
    assert.equal(isStaff(role), true);
  }
  assert.equal(isStaff('user'), false);
  assert.equal(isStaff('unknown'), false);
  assert.equal(normalizeRole('unknown'), 'user');
  assert.equal(normalizeRole('hr'), 'hr');
});

test('administrators hold every permission and employees hold none', () => {
  assert.deepEqual(permissionsForRole('admin'), PERMISSION_IDS);
  assert.deepEqual(permissionsForRole('user'), []);
  assert.equal(hasPermission('user', 'directory:read'), false);
});

test('director has executive oversight but cannot change settings or team access', () => {
  assert.equal(hasPermission('director', 'system:export'), true);
  assert.equal(hasPermission('director', 'audit:read'), true);
  assert.equal(hasPermission('director', 'settings:write'), false);
  assert.equal(hasPermission('director', 'users:manage'), false);
});

test('HR manages employees and onboarding but not exports or team access', () => {
  assert.equal(hasPermission('hr', 'directory:create'), true);
  assert.equal(hasPermission('hr', 'directory:update'), true);
  assert.equal(hasPermission('hr', 'directory:delete'), true);
  assert.equal(hasPermission('hr', 'onboarding:verify'), true);
  assert.equal(hasPermission('hr', 'onboarding:approve'), true);
  assert.equal(hasPermission('hr', 'leave:approve'), true);
  assert.equal(hasPermission('hr', 'leave:delete'), false);
  assert.equal(hasPermission('hr', 'attendance:manage'), false);
  assert.equal(hasPermission('hr', 'audit:read'), true);
  assert.equal(hasPermission('hr', 'system:export'), false);
  assert.equal(hasPermission('hr', 'users:manage'), false);
});

test('managers approve leave and chat but cannot edit the directory', () => {
  assert.equal(hasPermission('manager', 'directory:read'), true);
  assert.equal(hasPermission('manager', 'directory:create'), false);
  assert.equal(hasPermission('manager', 'directory:update'), false);
  assert.equal(hasPermission('manager', 'leave:approve'), true);
  assert.equal(hasPermission('manager', 'leave:delete'), false);
  assert.equal(hasPermission('manager', 'chat:write'), true);
  assert.equal(hasPermission('manager', 'onboarding:approve'), false);
});

test('assistants are read-only across their areas', () => {
  assert.equal(hasPermission('assistant', 'directory:read'), true);
  assert.equal(hasPermission('assistant', 'attendance:read'), true);
  assert.equal(hasPermission('assistant', 'leave:read'), true);
  assert.equal(hasPermission('assistant', 'directory:create'), false);
  assert.equal(hasPermission('assistant', 'leave:approve'), false);
  assert.equal(hasPermission('assistant', 'attendance:manage'), false);
  assert.equal(hasPermission('assistant', 'chat:write'), false);
});

test('destructive workforce actions default to administrators and directors', () => {
  for (const role of ['admin', 'director']) {
    assert.equal(hasPermission(role, 'leave:delete'), true);
    assert.equal(hasPermission(role, 'attendance:manage'), true);
  }
});

test('hasPermission requires every listed permission', () => {
  assert.equal(hasPermission('hr', 'directory:read', 'directory:update'), true);
  assert.equal(hasPermission('manager', 'directory:read', 'directory:update'), false);
});

test('the role catalog exposes only staff roles with valid permissions', () => {
  const catalog = roleCatalog();
  assert.deepEqual(catalog.map((entry) => entry.role), STAFF_ROLES);
  for (const entry of catalog) {
    assert.ok(entry.label);
    for (const permission of entry.permissions) {
      assert.ok(PERMISSION_IDS.includes(permission));
    }
    assert.deepEqual(entry.permissions, ROLE_PERMISSIONS[entry.role]);
  }
});