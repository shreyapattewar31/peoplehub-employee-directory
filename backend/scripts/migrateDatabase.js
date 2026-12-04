import mysql from 'mysql2/promise';
import { config, validateConfig } from '../src/config.js';
import { runMigrations } from '../migrations/001_expandPeopleHub.js';
import { runMigrations as runDeviceTokenMigrations } from '../migrations/002_deviceTokens.js';
import { runMigrations as runChatMigrations } from '../migrations/003_chat.js';
import { runMigrations as runOnboardingIdentityMigrations } from '../migrations/004_onboardingIdentityOnly.js';
import { runMigrations as runStaffRoleMigrations } from '../migrations/005_staffRoles.js';
import { runMigrations as runChatReadStateMigrations } from '../migrations/006_chatReadState.js';
import { runMigrations as runRolePermissionsMigrations } from '../migrations/007_rolePermissions.js';
import { runMigrations as runGranularPermissionsMigrations } from '../migrations/008_granularPermissions.js';

let connection;

try {
  validateConfig();
  connection = await mysql.createConnection(config.database);
  await runMigrations(connection, config.database.database);
  await runDeviceTokenMigrations(connection, config.database.database);
  await runChatMigrations(connection, config.database.database);
  await runOnboardingIdentityMigrations(connection, config.database.database);
  await runStaffRoleMigrations(connection, config.database.database);
  await runChatReadStateMigrations(connection, config.database.database);
  await runRolePermissionsMigrations(connection, config.database.database);
  await runGranularPermissionsMigrations(connection);
  console.log(`Database "${config.database.database}" migrations are complete.`);
} catch (error) {
  console.error(`Database migration failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await connection?.end();
}
