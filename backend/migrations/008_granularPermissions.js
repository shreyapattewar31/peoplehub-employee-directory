import { createHash } from 'node:crypto';
import { PERMISSION_IDS } from '../src/permissions.js';

const VERSION = '008_granularPermissions';
const CHECKSUM = createHash('sha256').update(`${VERSION}:granular-permissions`).digest('hex');

const LEGACY_EXPANSIONS = {
  'directory:write': ['directory:create', 'directory:update', 'directory:delete'],
  'workforce:read': ['attendance:read', 'leave:read'],
  'workforce:approve': ['leave:approve'],
  'onboarding:review': ['onboarding:verify', 'onboarding:approve'],
};

export async function runMigrations(connection) {
  const [rows] = await connection.query('SELECT role, permissions FROM role_permissions');

  for (const row of rows) {
    let list = row.permissions;
    if (typeof list === 'string') {
      try {
        list = JSON.parse(list);
      } catch {
        continue;
      }
    }
    if (!Array.isArray(list)) {
      continue;
    }

    const expanded = [...new Set(list.flatMap((id) => LEGACY_EXPANSIONS[id] ?? [id]))]
      .filter((id) => PERMISSION_IDS.includes(id));

    if (JSON.stringify(expanded) !== JSON.stringify(list)) {
      await connection.query(
        'UPDATE role_permissions SET permissions = ? WHERE role = ?',
        [JSON.stringify(expanded), row.role],
      );
    }
  }

  await connection.query(
    `INSERT INTO schema_migrations (version, checksum) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE checksum = VALUES(checksum)`,
    [VERSION, CHECKSUM],
  );
}