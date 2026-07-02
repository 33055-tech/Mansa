/**
 * MTI – Admin Controller
 *
 * HTTP handlers for the Super-Admin portal.
 * All endpoints require: authenticate + requireRole(SUPER_ADMIN)
 *
 * Endpoints:
 *   GET  /admin-portal/stats          – Platform dashboard stats
 *   GET  /admin-portal/users          – Paginated user list (with filters)
 *   GET  /admin-portal/users/:userId  – Full user detail
 *   POST /admin-portal/users/:userId/suspend    – Suspend user
 *   POST /admin-portal/users/:userId/reinstate  – Reinstate user
 *   POST /admin-portal/users/:userId/score      – Override MTI score
 *   GET  /admin-portal/config         – All global config entries
 *   GET  /admin-portal/config/:key    – Single config entry
 *   PUT  /admin-portal/config/:key    – Update config entry
 *   PUT  /admin-portal/config         – Batch update config
 *   GET  /admin-portal/audit-logs     – Paginated audit logs
 *   GET  /admin-portal/search         – Elasticsearch user search
 */

import { Request, Response, NextFunction } from 'express';
import {
  listUsers,
  getUserDetail,
  suspendUser,
  reinstateUser,
  overrideMtiScore,
  getPlatformStats,
  getAuditLogs,
  searchAllUsers,
} from '../services/admin.service';
import {
  getAllConfig,
  getConfig,
  setConfig,
  setConfigBatch,
} from '../services/globalConfig.service';
import { writeAuditLog } from '../services/audit.service';
import { AuditAction, UserRole, UserStatus, AuditAction as AA } from '@prisma/client';
import { AuthenticatedUser } from '../middleware/authenticate';
import { AppError, ErrorCodes } from '../middleware/errorHandler';

// ── Platform Stats ────────────────────────────────────────────

export const getStats = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const stats = await getPlatformStats();
    res.status(200).json({ success: true, data: { stats } });
  } catch (err) { next(err); }
};

// ── User Management ───────────────────────────────────────────

export const getUsers = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const admin = req.user as AuthenticatedUser;

    const query = {
      role:      req.query.role      as UserRole | undefined,
      status:    req.query.status    as UserStatus | undefined,
      county:    req.query.county    as string | undefined,
      minScore:  req.query.minScore  ? parseInt(String(req.query.minScore),  10) : undefined,
      maxScore:  req.query.maxScore  ? parseInt(String(req.query.maxScore),  10) : undefined,
      page:      req.query.page      ? parseInt(String(req.query.page),      10) : 1,
      limit:     req.query.limit     ? parseInt(String(req.query.limit),     10) : 20,
    };

    const result = await listUsers(query);

    await writeAuditLog({
      actorId:      admin.id,
      action:       AuditAction.ADMIN_VIEWED_USER,
      resourceType: 'UserList',
      metadata:     { filters: query },
      req,
    });

    res.status(200).json({
      success: true,
      data: {
        users: result.users,
        pagination: {
          page:       result.page,
          limit:      result.limit,
          total:      result.total,
          totalPages: Math.ceil(result.total / result.limit),
        },
      },
    });
  } catch (err) { next(err); }
};

export const getUserById = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const admin = req.user as AuthenticatedUser;
    const { userId } = req.params as { userId: string };

    const user = await getUserDetail(userId);

    await writeAuditLog({
      actorId:      admin.id,
      targetUserId: userId,
      action:       AuditAction.ADMIN_VIEWED_USER,
      resourceType: 'User',
      resourceId:   userId,
      req,
    });

    res.status(200).json({ success: true, data: { user } });
  } catch (err) { next(err); }
};

export const suspendUserHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const admin = req.user as AuthenticatedUser;
    const { userId } = req.params as { userId: string };
    const { reason } = req.body as { reason: string };

    if (!reason || reason.trim().length < 10) {
      throw new AppError('Suspension reason must be at least 10 characters.', 400, ErrorCodes.VALIDATION_ERROR);
    }

    await suspendUser(userId, admin.id, reason);

    res.status(200).json({
      success: true,
      message: 'User suspended successfully.',
      data:    { userId, reason },
    });
  } catch (err) { next(err); }
};

export const reinstateUserHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const admin = req.user as AuthenticatedUser;
    const { userId } = req.params as { userId: string };
    const { reason } = req.body as { reason: string };

    if (!reason || reason.trim().length < 10) {
      throw new AppError('Reinstatement reason must be at least 10 characters.', 400, ErrorCodes.VALIDATION_ERROR);
    }

    await reinstateUser(userId, admin.id, reason);

    res.status(200).json({
      success: true,
      message: 'User reinstated successfully.',
      data:    { userId, reason },
    });
  } catch (err) { next(err); }
};

export const overrideScore = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const admin = req.user as AuthenticatedUser;
    const { userId } = req.params as { userId: string };
    const { newScore, reason } = req.body as { newScore: number; reason: string };

    const result = await overrideMtiScore(userId, admin.id, newScore, reason);

    res.status(200).json({
      success: true,
      message: `MTI score updated from ${result.oldScore} to ${result.newScore}.`,
      data:    { userId, ...result, reason },
    });
  } catch (err) { next(err); }
};

// ── Global Config ─────────────────────────────────────────────

export const getConfigAll = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const config = await getAllConfig();
    res.status(200).json({ success: true, data: { config } });
  } catch (err) { next(err); }
};

export const getConfigByKey = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { key } = req.params as { key: string };
    const value = await getConfig(key);

    if (value === null) {
      throw new AppError(`Config key '${key}' not found.`, 404, ErrorCodes.NOT_FOUND);
    }

    res.status(200).json({ success: true, data: { key, value } });
  } catch (err) { next(err); }
};

export const updateConfigKey = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const admin = req.user as AuthenticatedUser;
    const { key } = req.params as { key: string };
    const { value } = req.body as { value: unknown };

    if (value === undefined) {
      throw new AppError('value is required.', 400, ErrorCodes.VALIDATION_ERROR);
    }

    const entry = await setConfig({ key, value, updatedById: admin.id });

    res.status(200).json({
      success: true,
      message: `Config '${key}' updated successfully.`,
      data:    { entry },
    });
  } catch (err) { next(err); }
};

export const updateConfigBatch = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const admin = req.user as AuthenticatedUser;
    const { updates } = req.body as { updates: Array<{ key: string; value: unknown }> };

    if (!Array.isArray(updates) || updates.length === 0) {
      throw new AppError('updates must be a non-empty array.', 400, ErrorCodes.VALIDATION_ERROR);
    }
    if (updates.length > 20) {
      throw new AppError('Cannot batch-update more than 20 config keys at once.', 400, ErrorCodes.VALIDATION_ERROR);
    }

    const entries = await setConfigBatch(updates, admin.id);

    res.status(200).json({
      success: true,
      message: `${entries.length} config entries updated.`,
      data:    { entries },
    });
  } catch (err) { next(err); }
};

// ── Audit Logs ────────────────────────────────────────────────

export const getAuditLogsHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const filters = {
      userId: req.query.userId as string | undefined,
      action: req.query.action as AuditAction | undefined,
      from:   req.query.from ? new Date(String(req.query.from)) : undefined,
      to:     req.query.to   ? new Date(String(req.query.to))   : undefined,
      page:   req.query.page  ? parseInt(String(req.query.page),  10) : 1,
      limit:  req.query.limit ? parseInt(String(req.query.limit), 10) : 50,
    };

    const result = await getAuditLogs(filters);

    res.status(200).json({
      success: true,
      data: {
        logs:  result.logs,
        total: result.total,
        page:  filters.page,
        limit: filters.limit,
      },
    });
  } catch (err) { next(err); }
};

// ── Elasticsearch Search ──────────────────────────────────────

export const searchUsers = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const query   = String(req.query.q ?? '');
    const role    = req.query.role   as string | undefined;
    const county  = req.query.county as string | undefined;
    const status  = req.query.status as string | undefined;
    const page    = parseInt(String(req.query.page  ?? '1'),  10);
    const limit   = parseInt(String(req.query.limit ?? '20'), 10);

    if (!query || query.trim().length < 2) {
      throw new AppError('Search query must be at least 2 characters.', 400, ErrorCodes.VALIDATION_ERROR);
    }

    const result = await searchAllUsers(query, { role, county, status }, page, limit);

    res.status(200).json({
      success: true,
      data: {
        results: result.results,
        total:   result.total,
        query,
        page,
        limit,
      },
    });
  } catch (err) { next(err); }
};
