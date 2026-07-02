/**
 * MTI – MongoDB Connection (Mongoose)
 *
 * Used for unstructured/semi-structured data:
 * – User activity logs
 * – Search preferences
 * – Location history
 * – Notification metadata
 */

import mongoose from 'mongoose';
import { env } from '../../config/env';
import { logger } from '../../config/logger';

mongoose.set('strictQuery', true);

// Mongoose connection events
mongoose.connection.on('connected', () =>
  logger.info('MongoDB connection established'),
);
mongoose.connection.on('disconnected', () =>
  logger.warn('MongoDB disconnected'),
);
mongoose.connection.on('error', (err) =>
  logger.error({ err }, 'MongoDB connection error'),
);
mongoose.connection.on('reconnected', () =>
  logger.info('MongoDB reconnected'),
);

export const connectMongo = async (): Promise<void> => {
  await mongoose.connect(env.MONGO_URI, {
    maxPoolSize: 10,
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 45_000,
  });
};

export const disconnectMongo = async (): Promise<void> => {
  await mongoose.disconnect();
};
