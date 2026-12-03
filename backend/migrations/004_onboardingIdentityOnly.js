import { createHash } from 'node:crypto';

const VERSION = '004_onboardingIdentityOnly';
const CHECKSUM = createHash('sha256').update(`${VERSION}:onboarding-identity-only`).digest('hex');

async function isNullable(connection, databaseName, table, column) {
  const [rows] = await connection.query(
    `SELECT IS_NULLABLE
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [databaseName, table, column],
  );
  return rows[0]?.IS_NULLABLE === 'YES';
}

async function makeNullable(connection, databaseName, table, column, definition) {
  if (!(await isNullable(connection, databaseName, table, column))) {
    await connection.query(`ALTER TABLE ${table} MODIFY COLUMN ${definition}`);
  }
}

export async function runMigrations(connection, databaseName) {
  await makeNullable(connection, databaseName, 'employees', 'department', 'department VARCHAR(100) NULL DEFAULT NULL');
  await makeNullable(connection, databaseName, 'employees', 'designation', 'designation VARCHAR(100) NULL DEFAULT NULL');
  await makeNullable(connection, databaseName, 'employees', 'joining_date', 'joining_date DATE NULL DEFAULT NULL');

  await connection.query(
    `INSERT INTO schema_migrations (version, checksum) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE checksum = VALUES(checksum)`,
    [VERSION, CHECKSUM],
  );
}