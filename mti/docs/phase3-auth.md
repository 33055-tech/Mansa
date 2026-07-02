# Phase 3 – Authentication, Authorisation & Session Management

## Architecture

```
Client (Browser)
    │
    │  POST /api/auth/login  { email, password, totpCode? }
    ▼
[authRateLimiter]  ← 10 req / 15 min per IP
    │
[validateLogin]    ← express-validator chains
    │
[handleValidationErrors] ← 400 if invalid
    │
[auth.controller → auth.service]
    │
    ├── Find user by email
    ├── bcrypt.compare(password, hash)   ← 12 salt rounds
    ├── Check 2FA (if enabled)
    │       └── verifyTotpCode(secret, totpCode)
    ├── signAccessToken  → HttpOnly cookie (15 min)
    ├── signRefreshToken → HttpOnly cookie (7 days)
    │       └── storeRefreshToken hash in Redis (sessions DB)
    └── writeAuditLog(USER_LOGIN)
```

## Token Lifecycle

```
┌──────────────────────────────────────────────┐
│               Access Token (15 min)           │
│  HttpOnly + Secure + SameSite=Strict cookie   │
│  Verified on every protected request          │
│  Blacklisted in Redis on logout               │
└──────────────────────────────────────────────┘

┌──────────────────────────────────────────────┐
│              Refresh Token (7 days)           │
│  HttpOnly + Secure + SameSite=Strict cookie   │
│  Path=/api/auth (only sent to auth endpoints) │
│  SHA-256 hash stored in Redis                 │
│  Rotated on every use (old token revoked)     │
│  All tokens revoked on password change        │
└──────────────────────────────────────────────┘
```

## 2FA Flow (TOTP – RFC 6238)

```
1. POST /api/auth/2fa/setup
   → generateTotpSecret() via speakeasy
   → QR code data URL + manual entry key returned
   → Secret cached in Redis for 5 min (setup window)

2. User scans QR in Google Authenticator / Authy

3. POST /api/auth/2fa/confirm  { totpCode: "123456" }
   → verifyTotpSetup(cachedSecret, code)
   → Encrypt secret with AES-256 → store in users.twoFaSecret
   → Audit log: TWO_FA_ENABLED

4. On subsequent logins:
   POST /api/auth/login  { email, password }
   → 202 { requiresTwoFa: true, userId }
   
   POST /api/auth/login  { email, password, totpCode: "123456" }
   → verifyTotpCode(encryptedSecret, code)
   → 200 with JWT cookies
```

## RBAC Matrix

| Route Pattern | RETAILER | WHOLESALER | SUPER_ADMIN |
|---|---|---|---|
| `/api/auth/*` | ✅ | ✅ | ✅ |
| `/api/trade-credits/request` | ✅ | ❌ | ✅ |
| `/api/trade-credits/approve` | ❌ | ✅ | ✅ |
| `/api/wallets/*` | ✅ | ✅ | ✅ |
| `/api/discovery/*` | ✅ | ✅ | ✅ |
| `/admin-portal/*` | ❌ | ❌ | ✅ |

## Password Requirements

- Minimum 8 characters, maximum 128
- At least one uppercase letter
- At least one lowercase letter  
- At least one number
- At least one special character
- New password must differ from current password

## Password Reset Flow

```
POST /api/auth/forgot-password  { email }
→ Generate 32-byte random hex token
→ SHA-256 hash stored in password_reset_tokens (expires 30 min)
→ Raw token emailed to user
→ Always returns 200 (never reveal if email exists)

POST /api/auth/reset-password  { token, newPassword }
→ SHA-256 hash of token → lookup in DB
→ Check usedAt is null AND expiresAt > now()
→ bcrypt.hash(newPassword, 12)
→ Update user.passwordHash
→ Mark token as used (usedAt = now())
→ revokeAllUserTokens() – all sessions invalidated
→ Audit log: PASSWORD_RESET_COMPLETED
```

## Audit Events (Phase 3)

All written to `audit_logs` table (immutable, append-only):

| Event | Trigger |
|---|---|
| `USER_REGISTERED` | Successful registration |
| `USER_LOGIN` | Successful login |
| `USER_LOGIN_FAILED` | Wrong password or 2FA failure |
| `USER_LOGOUT` | Explicit logout |
| `PASSWORD_CHANGED` | Change password endpoint |
| `PASSWORD_RESET_REQUESTED` | Forgot password |
| `PASSWORD_RESET_COMPLETED` | Reset password |
| `TWO_FA_ENABLED` | 2FA confirmed |
| `TWO_FA_DISABLED` | 2FA disabled |
| `TOKEN_REVOKED` | Manual token revocation |

## API Endpoints Summary

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/api/auth/register` | ❌ | Create Retailer or Wholesaler account |
| POST | `/api/auth/login` | ❌ | Login (with optional TOTP) |
| POST | `/api/auth/logout` | ✅ | Revoke tokens + clear cookies |
| POST | `/api/auth/refresh` | Cookie | Rotate refresh token |
| GET | `/api/auth/me` | ✅ | Get current user profile |
| POST | `/api/auth/verify-email` | ❌ | Verify email address |
| POST | `/api/auth/forgot-password` | ❌ | Request password reset link |
| POST | `/api/auth/reset-password` | ❌ | Complete password reset |
| POST | `/api/auth/change-password` | ✅ | Change password |
| POST | `/api/auth/2fa/setup` | ✅ | Get QR code for 2FA |
| POST | `/api/auth/2fa/confirm` | ✅ | Activate 2FA with OTP |
| POST | `/api/auth/2fa/disable` | ✅ | Disable 2FA (OTP required) |
