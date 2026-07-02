/**
 * MTI – MongoDB Schema: UserActivity
 *
 * Stores high-frequency, semi-structured user activity data
 * that doesn't need ACID guarantees:
 * – App navigation / page views
 * – Search queries and preferences
 * – Notification read receipts
 * – Location history (for "last known location" features)
 *
 * Sharded by userId for horizontal scalability.
 */

import mongoose, { Schema, Document, Model } from 'mongoose';

// ── Interfaces ────────────────────────────────────────────────

export interface ISearchPreference {
  searchTerm: string;
  county?: string;
  radiusKm?: number;
  searchedAt: Date;
}

export interface ILocationHistory {
  latitude: number;
  longitude: number;
  accuracy?: number;     // GPS accuracy in metres
  recordedAt: Date;
}

export interface INotificationRecord {
  notificationId: string;
  type: string;          // e.g., 'TRADE_CREDIT_APPROVED', 'SETTLEMENT_DUE'
  title: string;
  body: string;
  readAt?: Date;
  createdAt: Date;
}

export interface IUserActivity extends Document {
  userId: string;          // UUID – mirrors PostgreSQL users.id
  userRole: 'RETAILER' | 'WHOLESALER' | 'SUPER_ADMIN';

  // Recent searches (last 20, FIFO)
  searchHistory: ISearchPreference[];

  // Location history (last 50 points)
  locationHistory: ILocationHistory[];

  // Notifications (last 100)
  notifications: INotificationRecord[];

  // App session metadata
  lastActiveAt: Date;
  totalSessions: number;
  deviceTokens: string[];  // FCM push tokens for mobile

  // Preferences
  preferredLanguage: string;
  notificationsEnabled: boolean;

  createdAt: Date;
  updatedAt: Date;
}

// ── Sub-schemas ───────────────────────────────────────────────

const SearchPreferenceSchema = new Schema<ISearchPreference>(
  {
    searchTerm: { type: String, maxlength: 255 },
    county: { type: String, maxlength: 100 },
    radiusKm: { type: Number, min: 1, max: 200 },
    searchedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const LocationHistorySchema = new Schema<ILocationHistory>(
  {
    latitude: { type: Number, required: true, min: -90, max: 90 },
    longitude: { type: Number, required: true, min: -180, max: 180 },
    accuracy: { type: Number },
    recordedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const NotificationRecordSchema = new Schema<INotificationRecord>(
  {
    notificationId: { type: String, required: true },
    type: { type: String, required: true, maxlength: 100 },
    title: { type: String, required: true, maxlength: 255 },
    body: { type: String, required: true, maxlength: 1000 },
    readAt: { type: Date },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

// ── Main Schema ───────────────────────────────────────────────

const UserActivitySchema = new Schema<IUserActivity>(
  {
    // Sharding key – include in every query for performance
    userId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    userRole: {
      type: String,
      enum: ['RETAILER', 'WHOLESALER', 'SUPER_ADMIN'],
      required: true,
    },

    // Arrays capped via application logic (push + slice)
    searchHistory: {
      type: [SearchPreferenceSchema],
      default: [],
    },
    locationHistory: {
      type: [LocationHistorySchema],
      default: [],
    },
    notifications: {
      type: [NotificationRecordSchema],
      default: [],
    },

    lastActiveAt: { type: Date, default: Date.now },
    totalSessions: { type: Number, default: 0 },
    deviceTokens: { type: [String], default: [] },

    preferredLanguage: { type: String, default: 'en', maxlength: 10 },
    notificationsEnabled: { type: Boolean, default: true },
  },
  {
    timestamps: true,
    collection: 'user_activities',
  },
);

// ── Indexes ───────────────────────────────────────────────────
UserActivitySchema.index({ userId: 1 });
UserActivitySchema.index({ lastActiveAt: -1 });
UserActivitySchema.index({ 'notifications.readAt': 1 });

// ── Methods ───────────────────────────────────────────────────

/**
 * Add a search to history (max 20, most recent first).
 */
UserActivitySchema.methods.addSearch = function (
  search: Omit<ISearchPreference, 'searchedAt'>,
): void {
  this.searchHistory.unshift({ ...search, searchedAt: new Date() });
  if (this.searchHistory.length > 20) {
    this.searchHistory = this.searchHistory.slice(0, 20);
  }
};

/**
 * Record a location point (max 50, most recent first).
 */
UserActivitySchema.methods.recordLocation = function (
  location: Omit<ILocationHistory, 'recordedAt'>,
): void {
  this.locationHistory.unshift({ ...location, recordedAt: new Date() });
  if (this.locationHistory.length > 50) {
    this.locationHistory = this.locationHistory.slice(0, 50);
  }
};

/**
 * Add a notification (max 100, most recent first).
 */
UserActivitySchema.methods.addNotification = function (
  notification: Omit<INotificationRecord, 'createdAt'>,
): void {
  this.notifications.unshift({ ...notification, createdAt: new Date() });
  if (this.notifications.length > 100) {
    this.notifications = this.notifications.slice(0, 100);
  }
};

export const UserActivity: Model<IUserActivity> =
  mongoose.models.UserActivity ||
  mongoose.model<IUserActivity>('UserActivity', UserActivitySchema);
