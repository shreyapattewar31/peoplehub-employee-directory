import { createHash } from 'node:crypto';

const VERSION = '003_chat';
const CHECKSUM = createHash('sha256').update(`${VERSION}:chat-messages`).digest('hex');

export async function runMigrations(connection, databaseName) {
  await connection.query(
    `CREATE TABLE IF NOT EXISTS chat_messages (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT,
      employee_id INT UNSIGNED NOT NULL,
      sender_role ENUM('employee','admin') NOT NULL,
      sender_user_id INT UNSIGNED NOT NULL,
      body TEXT NOT NULL,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      PRIMARY KEY (id),
      KEY idx_chat_messages_employee (employee_id, id),
      CONSTRAINT fk_chat_messages_employee FOREIGN KEY (employee_id) REFERENCES employees (id) ON DELETE CASCADE,
      CONSTRAINT fk_chat_messages_sender FOREIGN KEY (sender_user_id) REFERENCES users (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  );

  await connection.query(
    `INSERT INTO schema_migrations (version, checksum) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE checksum = VALUES(checksum)`,
    [VERSION, CHECKSUM],
  );
}