import { Router } from 'express';
import { pool } from '../db.js';
import { auditedTransaction } from '../audit.js';
import { validateRegistration } from '../authValidation.js';
import { hashPassword } from '../auth.js';
import { toUtcIso } from '../utils/time.js';
import { validateId } from '../validation.js';
import {
  PERMISSIONS,
  PERMISSION_IDS,
  ROLE_LABELS,
  STAFF_ROLES,
  isStaff,
  permissionsForRole,
} from '../permissions.js';
import {
  effectivePermissions,
  effectiveRoleCatalog,
  resetRolePermissions,
  rolePermissionOverrides,
  saveRolePermissions,
} from '../rolePermissions.js';

const asyncHandler = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

function serializeStaffUser(row, permissions) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    roleLabel: ROLE_LABELS[row.role] || row.role,
    permissions: permissions ?? permissionsForRole(row.role),
    status: row.status,
    created_at: toUtcIso(row.created_at),
    updated_at: toUtcIso(row.updated_at),
  };
}

function validateStaffRole(role) {
  return typeof role === 'string' && STAFF_ROLES.includes(role) ? role : null;
}

export function createAdminUsersRouter(database = pool, {
  mutationLimiter = (req, res, next) => next(),
  turnstileMiddleware = (req, res, next) => next(),
} = {}) {
  const router = Router();

  router.get('/roles', asyncHandler(async (req, res) => {
    res.json({ data: { roles: await effectiveRoleCatalog(database), permissions: PERMISSIONS } });
  }));

  router.get('/', asyncHandler(async (req, res) => {
    const [rows] = await database.query(
      `SELECT id, name, email, role, status, created_at, updated_at
       FROM users
       WHERE employee_id IS NULL
       ORDER BY id ASC`,
    );
    const overrides = await rolePermissionOverrides(database);
    res.json({ data: rows.map((row) => serializeStaffUser(row, overrides.get(row.role))) });
  }));

  router.post('/', mutationLimiter, turnstileMiddleware, asyncHandler(async (req, res) => {
    const { errors, value } = validateRegistration(req.body);
    const role = validateStaffRole(req.body?.role);

    if (!role) {
      errors.role = 'Choose a valid staff role.';
    }

    if (Object.keys(errors).length > 0) {
      return res.status(400).json({ error: 'Validation failed.', errors });
    }

    const [existingUsers] = await database.query(
      'SELECT id FROM users WHERE email = ? LIMIT 1',
      [value.email],
    );
    if (existingUsers.length > 0) {
      return res.status(409).json({
        error: 'An account with this email already exists.',
        errors: { email: 'An account with this email already exists.' },
      });
    }

    const passwordHash = await hashPassword(value.password);
    let account;

    try {
      account = await auditedTransaction(
        database,
        req.user,
        (created) => ({
          action: 'account.created',
          entityType: 'account',
          entityId: created.id,
          summary: `Created ${ROLE_LABELS[created.role]} account for ${created.name}.`,
          details: { role: created.role },
          ipAddress: req.ip,
        }),
        async (connection) => {
          const [result] = await connection.query(
            `INSERT INTO users (name, email, password_hash, role, status)
             VALUES (?, ?, ?, ?, 'active')`,
            [value.name, value.email, passwordHash, role],
          );
          const [rows] = await connection.query(
            'SELECT id, name, email, role, status, created_at, updated_at FROM users WHERE id = ?',
            [result.insertId],
          );
          return rows[0];
        },
      );
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({
          error: 'An account with this email already exists.',
          errors: { email: 'An account with this email already exists.' },
        });
      }
      throw error;
    }

    return res.status(201).json({
      data: serializeStaffUser(account, await effectivePermissions(database, account.role)),
    });
  }));

  router.patch('/:id/role', mutationLimiter, asyncHandler(async (req, res) => {
    const id = validateId(req.params.id);
    const role = validateStaffRole(req.body?.role);

    if (!id) {
      return res.status(400).json({ error: 'Invalid account ID.' });
    }
    if (!role) {
      return res.status(400).json({ error: 'Validation failed.', errors: { role: 'Choose a valid staff role.' } });
    }
    if (id === req.user.id) {
      return res.status(409).json({ error: 'You cannot change your own role.' });
    }

    const updated = await auditedTransaction(
      database,
      req.user,
      (result) => result ? {
        action: 'account.role_updated',
        entityType: 'account',
        entityId: result.id,
        summary: `Changed ${result.name} from ${ROLE_LABELS[result.previousRole]} to ${ROLE_LABELS[result.role]}.`,
        details: { previousRole: result.previousRole, role: result.role },
        ipAddress: req.ip,
      } : null,
      async (connection) => {
        const [rows] = await connection.query(
          'SELECT id, name, email, role, status, employee_id, created_at, updated_at FROM users WHERE id = ? FOR UPDATE',
          [id],
        );
        const target = rows[0];

        if (!target || target.employee_id !== null || !isStaff(target.role)) {
          const error = new Error('Only staff accounts can be assigned roles.');
          error.status = 404;
          throw error;
        }

        if (target.role === role) {
          return null;
        }

        if (target.role === 'admin' && role !== 'admin') {
          const [adminRows] = await connection.query(
            "SELECT COUNT(*) AS total FROM users WHERE role = 'admin' AND employee_id IS NULL",
          );
          if (Number(adminRows[0].total) <= 1) {
            const error = new Error('At least one administrator must remain.');
            error.status = 409;
            throw error;
          }
        }

        await connection.query('UPDATE users SET role = ? WHERE id = ?', [role, id]);
        const [updatedRows] = await connection.query(
          'SELECT id, name, email, role, status, created_at, updated_at FROM users WHERE id = ?',
          [id],
        );
        return { ...updatedRows[0], previousRole: target.role };
      },
    );

    if (!updated) {
      const [rows] = await database.query(
        'SELECT id, name, email, role, status, created_at, updated_at FROM users WHERE id = ?',
        [id],
      );
      return res.json({
        data: serializeStaffUser(rows[0], await effectivePermissions(database, rows[0].role)),
        unchanged: true,
      });
    }

    return res.json({
      data: serializeStaffUser(updated, await effectivePermissions(database, updated.role)),
    });
  }));

  router.put('/roles/:role/permissions', mutationLimiter, asyncHandler(async (req, res) => {
    const role = validateStaffRole(req.params.role);
    if (!role) {
      return res.status(400).json({ error: 'Validation failed.', errors: { role: 'Choose a valid staff role.' } });
    }

    const submitted = req.body?.permissions;
    if (!Array.isArray(submitted) || submitted.some((id) => typeof id !== 'string' || !PERMISSION_IDS.includes(id))) {
      return res.status(400).json({
        error: 'Validation failed.',
        errors: { permissions: 'Permissions must be a list of known permission keys.' },
      });
    }

    const permissions = [...new Set(submitted)];
    if (role === 'admin' && !permissions.includes('users:manage')) {
      return res.status(409).json({
        error: 'The administrator role must keep "Manage team access" so permissions can always be restored.',
      });
    }

    await auditedTransaction(
      database,
      req.user,
      {
        action: 'role.permissions_updated',
        entityType: 'role',
        entityId: null,
        summary: `Updated ${ROLE_LABELS[role]} permissions (${permissions.length} granted).`,
        details: { role, permissions },
        ipAddress: req.ip,
      },
      (connection) => saveRolePermissions(connection, role, permissions, req.user.id),
    );

    const [entry] = (await effectiveRoleCatalog(database)).filter((item) => item.role === role);
    return res.json({ data: entry });
  }));

  router.delete('/roles/:role/permissions', mutationLimiter, asyncHandler(async (req, res) => {
    const role = validateStaffRole(req.params.role);
    if (!role) {
      return res.status(400).json({ error: 'Validation failed.', errors: { role: 'Choose a valid staff role.' } });
    }

    await auditedTransaction(
      database,
      req.user,
      {
        action: 'role.permissions_reset',
        entityType: 'role',
        entityId: null,
        summary: `Reset ${ROLE_LABELS[role]} permissions to the built-in defaults.`,
        details: { role },
        ipAddress: req.ip,
      },
      (connection) => resetRolePermissions(connection, role),
    );

    const [entry] = (await effectiveRoleCatalog(database)).filter((item) => item.role === role);
    return res.json({ data: entry });
  }));

  return router;
}