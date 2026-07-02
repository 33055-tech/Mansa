/**
 * MTI – MongoDB Schema: UserProfile
 *
 * Stores flexible, rapidly-changing profile metadata
 * that doesn't fit neatly into the relational schema:
 * – Onboarding progress steps
 * – KYC document metadata (not actual files – those go to object storage)
 * – Social proof data (testimonials, review tags)
 * – Feature flags per user
 * – UI customisation preferences
 */

import mongoose, { Schema, Document, Model } from 'mongoose';

// ── Interfaces ────────────────────────────────────────────────

export interface IOnboardingStep {
  stepKey: string;           // e.g., 'EMAIL_VERIFIED', 'TILL_VERIFIED', 'PROFILE_COMPLETE'
  completedAt?: Date;
  skippedAt?: Date;
}

export interface IKycDocument {
  documentType: string;      // 'NATIONAL_ID' | 'KRA_PIN' | 'BUSINESS_PERMIT'
  documentNumber?: string;   // Encrypted at rest
  uploadedAt: Date;
  verifiedAt?: Date;
  verificationStatus: 'PENDING' | 'VERIFIED' | 'REJECTED';
  rejectionReason?: string;
}

export interface IUserProfile extends Document {
  userId: string;            // UUID – mirrors PostgreSQL users.id
  userRole: 'RETAILER' | 'WHOLESALER' | 'SUPER_ADMIN';

  // Onboarding progress
  onboardingSteps: IOnboardingStep[];
  onboardingComplete: boolean;

  // KYC
  kycDocuments: IKycDocument[];
  kycComplete: boolean;

  // Profile media
  avatarUrl?: string;
  bannerUrl?: string;

  // Feature flags (overrides global flags for this user)
  featureFlags: Record<string, boolean>;

  // UI preferences
  theme: 'light' | 'dark' | 'system';
  dashboardLayout?: Record<string, unknown>;

  // Business metadata
  businessDescription?: string;
  businessTags: string[];       // e.g., ['groceries', 'electronics']
  operatingHours?: Record<string, string>; // { mon: '8am-6pm', ... }

  createdAt: Date;
  updatedAt: Date;
}

// ── Sub-schemas ───────────────────────────────────────────────

const OnboardingStepSchema = new Schema<IOnboardingStep>(
  {
    stepKey: { type: String, required: true, maxlength: 100 },
    completedAt: { type: Date },
    skippedAt: { type: Date },
  },
  { _id: false },
);

const KycDocumentSchema = new Schema<IKycDocument>(
  {
    documentType: { type: String, required: true, maxlength: 50 },
    documentNumber: { type: String, maxlength: 255 }, // Encrypted
    uploadedAt: { type: Date, default: Date.now },
    verifiedAt: { type: Date },
    verificationStatus: {
      type: String,
      enum: ['PENDING', 'VERIFIED', 'REJECTED'],
      default: 'PENDING',
    },
    rejectionReason: { type: String, maxlength: 500 },
  },
  { _id: false },
);

// ── Main Schema ───────────────────────────────────────────────

const UserProfileSchema = new Schema<IUserProfile>(
  {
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

    onboardingSteps: { type: [OnboardingStepSchema], default: [] },
    onboardingComplete: { type: Boolean, default: false },

    kycDocuments: { type: [KycDocumentSchema], default: [] },
    kycComplete: { type: Boolean, default: false },

    avatarUrl: { type: String, maxlength: 500 },
    bannerUrl: { type: String, maxlength: 500 },

    featureFlags: { type: Map, of: Boolean, default: {} },
    theme: { type: String, enum: ['light', 'dark', 'system'], default: 'system' },
    dashboardLayout: { type: Schema.Types.Mixed },

    businessDescription: { type: String, maxlength: 1000 },
    businessTags: { type: [String], default: [] },
    operatingHours: { type: Map, of: String },
  },
  {
    timestamps: true,
    collection: 'user_profiles',
  },
);

// ── Indexes ───────────────────────────────────────────────────
UserProfileSchema.index({ userId: 1 });
UserProfileSchema.index({ businessTags: 1 });
UserProfileSchema.index({ onboardingComplete: 1 });
UserProfileSchema.index({ kycComplete: 1 });

// ── Statics ───────────────────────────────────────────────────

/**
 * Mark an onboarding step as complete.
 */
UserProfileSchema.methods.completeStep = function (stepKey: string): void {
  const existing = this.onboardingSteps.find(
    (s: IOnboardingStep) => s.stepKey === stepKey,
  );
  if (existing) {
    existing.completedAt = new Date();
  } else {
    this.onboardingSteps.push({ stepKey, completedAt: new Date() });
  }
};

export const UserProfile: Model<IUserProfile> =
  mongoose.models.UserProfile ||
  mongoose.model<IUserProfile>('UserProfile', UserProfileSchema);
