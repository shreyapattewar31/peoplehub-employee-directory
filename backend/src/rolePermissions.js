import {
  PERMISSION_IDS,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  STAFF_ROLES,
  permissionsForRole,
} from './permissions.js';

function sanitizePermissions(value) {
  let list = value;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(list)) {
    return null;
  }
  return [...new Set(list.filter((id) => PERMISSION_IDS.includes(id)))];
}

export async function rolePermissionOverrides(database) {
  const [rows] = await database.query('SELECT role, permissions FROM role_permissions');
  const overrides = new Map();
  for (const row of rows) {
    const permissions = sanitizePermissions(row.permissions);
    if (permissions) {
      overrides.set(row.role, permissions);
    }
  }
  return overrides;
}

export async function effectivePermissions(database, role) {
  const [rows] = await database.query(
    'SELECT permissions FROM role_permissions WHERE role = ? LIMIT 1',
    [role],
  );
  const permissions = rows[0] ? sanitizePermissions(rows[0].permissions) : null;
  return permissions ?? permissionsForRole(role);
}

export async function effectiveRoleCatalog(database) {
  const overrides = await rolePermissionOverrides(database);
  return STAFF_ROLES.map((role) => ({
    role,
    label: ROLE_LABELS[role],
    description: ROLE_DESCRIPTIONS[role],
    permissions: overrides.get(role) ?? permissionsForRole(role),
    defaultPermissions: permissionsForRole(role),
    customized: overrides.has(role),
  }));
}

export async function saveRolePermissions(database, role, permissions, userId) {
  await database.query(
    `INSERT INTO role_permissions (role, permissions, updated_by) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE permissions = VALUES(permissions), updated_by = VALUES(updated_by)`,
    [role, JSON.stringify(permissions), userId ?? null],
  );
}

export async function resetRolePermissions(database, role) {
  await database.query('DELETE FROM role_permissions WHERE role = ?', [role]);
}