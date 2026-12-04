import { createHash } from 'node:crypto';

const VERSION = '007_rolePermissions';
const CHECKSUM = createHash('sha256').update(`${VERSION}:role-permissions`).digest('hex');

async function hasRolePermissionsTable(connection, databaseName) {
  const [rows] = await connection.query(
    `SELECT TABLE_NAME FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'role_permissions'`,
    [databaseName],
  );
  return rows.length > 0;
}

export async function runMigrations(connection, databaseName) {
  if (!(await hasRolePermissionsTable(connection, databaseName))) {
    await connection.query(
      `CREATE TABLE role_permissions (
         role VARCHAR(20) NOT NULL,
         permissions JSON NOT NULL,
         updated_by INT UNSIGNED NULL,
         updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
         PRIMARY KEY (role)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    );
  }

  await connection.query(
    `INSERT INTO schema_migrations (version, checksum) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE checksum = VALUES(checksum)`,
    [VERSION, CHECKSUM],
  );
}