/**
 * MTI – Socket.io Server
 *
 * Real-time event broadcasting for the Admin Portal.
 * Events are emitted to all active admin dashboards on:
 *   – Every audit log entry (any user action)
 *   – Global config changes
 *   – MTI score overrides
 *   – User suspension / reinstatement
 *   – Settlement completions
 *   – System alerts (payment failures, DB issues)
 *
 * Security:
 *   – Only SUPER_ADMIN JWT cookies are accepted on connect
 *   – Each socket is verified on the handshake
 *   – Non-admins are disconnected immediately
 */

import { Server as HttpServer } from 'http';
import { Server as SocketServer, Socket } from 'socket.io';
import { verifyAccessToken } from '../services/token.service';
import { logger } from '../config/logger';
import { env } from '../config/env';

// ── Singleton ─────────────────────────────────────────────────
let io: SocketServer | null = null;

// ── Event names (type-safe contract shared with frontend) ──────
export const SOCKET_EVENTS = {
  // Server → Client
  AUDIT_LOG:        'admin:audit_log',
  CONFIG_CHANGED:   'admin:config_changed',
  SCORE_OVERRIDE:   'admin:score_override',
  USER_SUSPENDED:   'admin:user_suspended',
  USER_REINSTATED:  'admin:user_reinstated',
  SETTLEMENT_DONE:  'admin:settlement_completed',
  SYSTEM_ALERT:     'admin:system_alert',
  STATS_UPDATE:     'admin:stats_update',

  // Client → Server
  SUBSCRIBE_AUDIT:  'admin:subscribe_audit',
  REQUEST_STATS:    'admin:request_stats',
} as const;

export type SocketEvent = (typeof SOCKET_EVENTS)[keyof typeof SOCKET_EVENTS];

// ── Initialise Socket.io ──────────────────────────────────────

export const initSocketServer = (httpServer: HttpServer): SocketServer => {
  io = new SocketServer(httpServer, {
    cors: {
      origin:      env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()),
      credentials: true,
    },
    // Namespace for admin only
    path: '/socket.io',
    transports: ['websocket', 'polling'],
  });

  // ── Auth middleware – verify JWT on every connection ──────────
  io.use(async (socket: Socket, next) => {
    try {
      // Accept token from cookie or handshake auth header
      const rawToken =
        (socket.handshake.headers.cookie
          ?.split(';')
          .find((c) => c.trim().startsWith('mti_access='))
          ?.split('=')[1]) ??
        (socket.handshake.auth as { token?: string }).token;

      if (!rawToken) {
        return next(new Error('UNAUTHORISED: No access token'));
      }

      const payload = await verifyAccessToken(rawToken);
      if (!payload) {
        return next(new Error('UNAUTHORISED: Invalid token'));
      }

      if (payload.role !== 'SUPER_ADMIN') {
        return next(new Error('FORBIDDEN: Admin access required'));
      }

      // Attach user info to socket for later use
      socket.data.userId = payload.sub;
      socket.data.role   = payload.role;
      socket.data.email  = payload.email;

      logger.info(
        { socketId: socket.id, adminId: payload.sub },
        'Admin socket connected',
      );
      next();
    } catch (err) {
      logger.warn({ err }, 'Socket auth failed');
      next(new Error('UNAUTHORISED'));
    }
  });

  // ── Connection handler ────────────────────────────────────────
  io.on('connection', (socket: Socket) => {
    // Automatically join the admin broadcast room
    void socket.join('admins');

    socket.on('disconnect', (reason) => {
      logger.info(
        { socketId: socket.id, adminId: socket.data.userId as string, reason },
        'Admin socket disconnected',
      );
    });

    socket.on('error', (err) => {
      logger.error({ err, socketId: socket.id }, 'Socket error');
    });

    // Allow clients to request a stats refresh
    socket.on(SOCKET_EVENTS.REQUEST_STATS, () => {
      // Stats computed and emitted from the admin service
      logger.debug({ socketId: socket.id }, 'Stats refresh requested');
    });
  });

  logger.info('Socket.io server initialised (admin namespace)');
  return io;
};

// ── Broadcast helpers ─────────────────────────────────────────

/**
 * Emit an event to all connected admin sockets.
 * Safe to call even before Socket.io is initialised (logs warning).
 */
export const broadcastToAdmins = (event: SocketEvent, payload: unknown): void => {
  if (!io) {
    logger.warn({ event }, 'Socket.io not initialised – cannot broadcast');
    return;
  }
  io.to('admins').emit(event, payload);
};

/**
 * Broadcast a new audit log entry in real-time.
 */
export const broadcastAuditLog = (entry: {
  id:           string;
  action:       string;
  actorId?:     string | null;
  targetUserId?: string | null;
  resourceType?: string | null;
  resourceId?:  string | null;
  metadata?:    unknown;
  ipAddress?:   string | null;
  createdAt:    Date;
}): void => {
  broadcastToAdmins(SOCKET_EVENTS.AUDIT_LOG, entry);
};

/**
 * Broadcast a global config change.
 */
export const broadcastConfigChange = (change: {
  key:          string;
  oldValue:     string;
  newValue:     string;
  changedById:  string;
  changedAt:    Date;
}): void => {
  broadcastToAdmins(SOCKET_EVENTS.CONFIG_CHANGED, change);
};

/**
 * Broadcast an MTI score override.
 */
export const broadcastScoreOverride = (data: {
  userId:       string;
  businessName: string;
  oldScore:     number;
  newScore:     number;
  reason:       string;
  adminId:      string;
  overriddenAt: Date;
}): void => {
  broadcastToAdmins(SOCKET_EVENTS.SCORE_OVERRIDE, data);
};

/**
 * Broadcast a system alert (payment failure, DB issue, etc.).
 */
export const broadcastSystemAlert = (alert: {
  severity:  'warning' | 'error' | 'critical';
  message:   string;
  context?:  unknown;
  timestamp: Date;
}): void => {
  broadcastToAdmins(SOCKET_EVENTS.SYSTEM_ALERT, alert);
};

export const getSocketServer = (): SocketServer | null => io;
