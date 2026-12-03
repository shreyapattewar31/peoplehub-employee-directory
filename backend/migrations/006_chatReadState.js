import { createHash } from 'node:crypto';

const VERSION = '006_chatReadState';
const CHECKSUM = createHash('sha256').update(`${VERSION}:chat-read-state`).digest('hex');

async function hasReadColumn(connection, databaseName) {
  const [rows] = await connection.query(
    `SELECT COLUMN_NAME
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'chat_messages' AND COLUMN_NAME = 'read_at'`,
    [databaseName],
  );
  return rows.length > 0;
}

export async function runMigrations(connection, databaseName) {
  if (!(await hasReadColumn(connection, databaseName))) {
    await connection.query(
      'ALTER TABLE chat_messages ADD COLUMN read_at DATETIME(6) NULL AFTER created_at',
    );
  }

  await connection.query(
    `INSERT INTO schema_migrations (version, checksum) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE checksum = VALUES(checksum)`,
    [VERSION, CHECKSUM],
  );
}