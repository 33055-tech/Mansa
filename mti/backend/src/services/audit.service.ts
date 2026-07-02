/**
 * MTI – Audit Service
 *
 * Records every sensitive action to the immutable audit_logs table.
 * Logs are append-only – never updated or deleted.
 *
 * Also broadcasts real-time events to admin dashboards via Socket.io
 * (wired up in Phase 8).
 */

import { AuditAction, Prisma } from '@prisma/client';
import { prisma } from '../database/prisma/client';
import { logger } from '../config/logger';
import { Request } from 'express';
import { broadcastAuditLog } from '../config/socket';

// ── Types ─────────────────────────────────────────────────────

export interface AuditContext {
  actorId?: string;       // User performing the action (null for system events)
  targetUserId?: string;  // User affected by the action
  action: AuditAction;
  resourceType?: string;  // e.g. 'TradeCredit', 'User', 'GlobalConfig'
  resourceId?: string;    // UUID of the affected resource
  metadata?: Record<string, unknown>; // { before, after, reason }
  req?: Request;          // For IP and user-agent extraction
}

// ── Core audit logger ─────────────────────────────────────────

/**
 * Write a single audit log entry.
 * Intentionally never throws – a logging failure must not break the main flow.
 */
export const writeAuditLog = async (ctx: AuditContext): Promise<void> => {
  try {
    const ipAddress = ctx.req
      ? (ctx.req.ip ?? ctx.req.socket?.remoteAddress ?? null)
      : null;
    const userAgent = ctx.req
      ? (ctx.req.headers['user-agent'] ?? null)
      : null;

    const log = await prisma.auditLog.create({
      data: {
        actorId:      ctx.actorId    ?? null,
        targetUserId: ctx.targetUserId ?? null,
        action:       ctx.action,
        resourceType: ctx.resourceType ?? null,
        resourceId:   ctx.resourceId   ?? null,
        metadata:     ctx.metadata ? (ctx.metadata as Prisma.InputJsonValue) : undefined,
        ipAddress:    ipAddress ? String(ipAddress) : null,
        userAgent:    userAgent ? String(userAgent) : null,
      },
    });

    // Structured log (also captured by ELK in Phase 10)
    // Broadcast to all active admin dashboards in real-time
    broadcastAuditLog({
      id:           log.id,
      action:       log.action,
      actorId:      log.actorId,
      targetUserId: log.targetUserId,
      resourceType: log.resourceType,
      resourceId:   log.resourceId,
      metadata:     log.metadata,
      ipAddress:    log.ipAddress,
      createdAt:    log.createdAt,
    });

    logger.info(
      {
        audit:        true,
        action:       ctx.action,
        actorId:      ctx.actorId,
        targetUserId: ctx.targetUserId,
        resourceType: ctx.resourceType,
        resourceId:   ctx.resourceId,
      },
      `Audit: ${ctx.action}`,
    );
  } catch (err) {
    // Never let audit failure crash the application
    logger.error({ err, action: ctx.action }, 'Failed to write audit log');
  }
};

// ── Convenience wrappers ──────────────────────────────────────

export const auditUserLogin = (userId: string, req: Request): Promise<void> =>
  writeAuditLog({ actorId: userId, targetUserId: userId, action: AuditAction.USER_LOGIN, req });

export const auditLoginFailed = (email: string, req: Request): Promise<void> =>
  writeAuditLog({
    action: AuditAction.USER_LOGIN_FAILED,
    metadata: { email },
    req,
  });

export const auditLogout = (userId: string, req: Request): Promise<void> =>
  writeAuditLog({ actorId: userId, targetUserId: userId, action: AuditAction.USER_LOGOUT, req });

export const auditRegister = (userId: string, req: Request): Promise<void> =>
  writeAuditLog({ actorId: userId, targetUserId: userId, action: AuditAction.USER_REGISTERED, req });

export const auditPasswordChanged = (userId: string, req: Request): Promise<void> =>
  writeAuditLog({ actorId: userId, targetUserId: userId, action: AuditAction.PASSWORD_CHANGED, req });

export const auditPasswordResetRequested = (userId: string, req: Request): Promise<void> =>
  writeAuditLog({ actorId: userId, targetUserId: userId, action: AuditAction.PASSWORD_RESET_REQUESTED, req });

export const auditPasswordResetCompleted = (userId: string, req: Request): Promise<void> =>
  writeAuditLog({ actorId: userId, targetUserId: userId, action: AuditAction.PASSWORD_RESET_COMPLETED, req });

export const audit2FaEnabled = (userId: string, req: Request): Promise<void> =>
  writeAuditLog({ actorId: userId, targetUserId: userId, action: AuditAction.TWO_FA_ENABLED, req });

export const audit2FaDisabled = (userId: string, req: Request): Promise<void> =>
  writeAuditLog({ actorId: userId, targetUserId: userId, action: AuditAction.TWO_FA_DISABLED, req });

export const auditTokenRevoked = (userId: string): Promise<void> =>
  writeAuditLog({ actorId: userId, targetUserId: userId, action: AuditAction.TOKEN_REVOKED });
