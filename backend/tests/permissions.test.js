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
  assert.equal(hasPermission('hr', 'directory:write'), true);
  assert.equal(hasPermission('hr', 'onboarding:review'), true);
  assert.equal(hasPermission('hr', 'workforce:approve'), true);
  assert.equal(hasPermission('hr', 'audit:read'), true);
  assert.equal(hasPermission('hr', 'system:export'), false);
  assert.equal(hasPermission('hr', 'users:manage'), false);
});

test('managers approve leave and chat but cannot edit the directory', () => {
  assert.equal(hasPermission('manager', 'directory:read'), true);
  assert.equal(hasPermission('manager', 'directory:write'), false);
  assert.equal(hasPermission('manager', 'workforce:approve'), true);
  assert.equal(hasPermission('manager', 'chat:write'), true);
  assert.equal(hasPermission('manager', 'onboarding:review'), false);
});

test('assistants are read-only across their areas', () => {
  assert.equal(hasPermission('assistant', 'directory:read'), true);
  assert.equal(hasPermission('assistant', 'workforce:read'), true);
  assert.equal(hasPermission('assistant', 'directory:write'), false);
  assert.equal(hasPermission('assistant', 'workforce:approve'), false);
  assert.equal(hasPermission('assistant', 'chat:write'), false);
});

test('hasPermission requires every listed permission', () => {
  assert.equal(hasPermission('hr', 'directory:read', 'directory:write'), true);
  assert.equal(hasPermission('manager', 'directory:read', 'directory:write'), false);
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