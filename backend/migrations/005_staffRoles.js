import { createHash } from 'node:crypto';

const VERSION = '005_staffRoles';
const CHECKSUM = createHash('sha256').update(`${VERSION}:staff-roles`).digest('hex');
const ROLE_ENUM = "ENUM('admin', 'director', 'manager', 'hr', 'assistant', 'user')";

async function roleColumnType(connection, databaseName) {
  const [rows] = await connection.query(
    `SELECT COLUMN_TYPE
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role'`,
    [databaseName],
  );
  return rows[0]?.COLUMN_TYPE || '';
}

export async function runMigrations(connection, databaseName) {
  const columnType = await roleColumnType(connection, databaseName);

  if (!columnType.includes('director')) {
    await connection.query(
      `ALTER TABLE users MODIFY COLUMN role ${ROLE_ENUM} NOT NULL DEFAULT 'user'`,
    );
  }

  await connection.query(
    `INSERT INTO schema_migrations (version, checksum) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE checksum = VALUES(checksum)`,
    [VERSION, CHECKSUM],
  );
}