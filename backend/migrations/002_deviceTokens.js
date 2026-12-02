import { createHash } from 'node:crypto';

const VERSION = '002_deviceTokens';
const CHECKSUM = createHash('sha256').update(`${VERSION}:device-tokens`).digest('hex');

export async function runMigrations(connection, databaseName) {
  await connection.query(
    `CREATE TABLE IF NOT EXISTS device_tokens (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id INT UNSIGNED NOT NULL,
      token VARCHAR(512) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      platform ENUM('android','ios','web') NOT NULL DEFAULT 'android',
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      PRIMARY KEY (id),
      UNIQUE KEY uq_device_tokens_token (token),
      KEY idx_device_tokens_user (user_id),
      CONSTRAINT fk_device_tokens_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  );

  await connection.query(
    `INSERT INTO schema_migrations (version, checksum) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE checksum = VALUES(checksum)`,
    [VERSION, CHECKSUM],
  );
}