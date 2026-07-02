/**
 * MTI – 404 Not Found Handler
 * Catches all requests that don't match any route.
 */

import { Request, Response } from 'express';

export const notFoundHandler = (req: Request, res: Response): void => {
  res.status(404).json({
    success: false,
    code: 'NOT_FOUND',
    message: `Route '${req.method} ${req.originalUrl}' does not exist on this server.`,
  });
};
