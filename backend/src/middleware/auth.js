import { pool } from '../db.js';
import {
  destroySession,
  getSessionUser,
  SESSION_COOKIE_NAME,
  sessionCookieOptions,
} from '../auth.js';
import { permissionsForRole } from '../permissions.js';
import { effectivePermissions } from '../rolePermissions.js';

export function createAuthMiddleware(database = pool) {
  return async (req, res, next) => {
    try {
      const user = await getSessionUser(database, req.cookies?.[SESSION_COOKIE_NAME]);

      if (!user) {
        res.clearCookie(SESSION_COOKIE_NAME, sessionCookieOptions);
        return res.status(401).json({ error: 'Please sign in to continue.' });
      }

      if (user.status !== 'active' || (user.employee_id && (user.deleted_at || user.onboarding_status !== 'approved'))) {
        await destroySession(database, req.cookies?.[SESSION_COOKIE_NAME]);
        res.clearCookie(SESSION_COOKIE_NAME, sessionCookieOptions);
        return res.status(403).json({
          error: user.status === 'pending'
            ? 'Your account is awaiting administrator approval.'
            : user.status === 'blocked'
              ? 'Your account has been blocked. Contact an administrator.'
              : 'Your employee account is not active.',
          code: user.status === 'pending' ? 'ACCOUNT_PENDING' : 'ACCOUNT_INACTIVE',
        });
      }

      user.permissions = await effectivePermissions(database, user.role);
      req.user = user;
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

export function requirePermission(...permissions) {
  return (req, res, next) => {
    const granted = Array.isArray(req.user?.permissions)
      ? req.user.permissions
      : permissionsForRole(req.user?.role);

    if (!permissions.every((permission) => granted.includes(permission))) {
      return res.status(403).json({
        error: 'You do not have permission to perform this action.',
        code: 'FORBIDDEN',
      });
    }

    return next();
  };
}

export const requireAuth = createAuthMiddleware();
