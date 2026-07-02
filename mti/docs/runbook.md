# MTI – Production Deployment Runbook

## Pre-Deployment Checklist

```
□ All tests pass locally:         npm test
□ No lint errors:                 npm run lint
□ No security vulnerabilities:    npm audit --audit-level=high
□ .env.production is populated
□ Docker images build successfully: docker-compose build
□ DB migration verified on staging: npm --workspace=backend run db:migrate:prod
□ Elasticsearch indices initialised
□ Daraja C2B URLs registered with Safaricom
□ Slack webhook URL configured and tested
□ Platform Revenue Wallet UUID set in env
```

---

## Environment Variables Checklist

Set these via your secrets manager (AWS Secrets Manager, K8s Secrets, etc.):

```bash
# Critical – application won't start without these
DATABASE_URL
MONGO_URI
REDIS_HOST / REDIS_PASSWORD
JWT_ACCESS_SECRET   # 64+ random chars
JWT_REFRESH_SECRET  # 64+ random chars
COOKIE_SECRET       # 64+ random chars
FIELD_ENCRYPTION_KEY # 32-byte hex

# Daraja (M-PESA)
DARAJA_ENVIRONMENT=production
DARAJA_CONSUMER_KEY
DARAJA_CONSUMER_SECRET
DARAJA_SHORTCODE
DARAJA_PASSKEY
DARAJA_CALLBACK_BASE_URL  # Must be public HTTPS URL

# Platform wallet
PLATFORM_REVENUE_WALLET_UUID

# Alerting
SLACK_WEBHOOK_URL
ALERT_EMAIL
SMTP_HOST / SMTP_USER / SMTP_PASSWORD
```

---

## Blue-Green Deployment

### Infrastructure Layout

```
Load Balancer
    │
    ├── GREEN  (active)  ports 4001 (API) / 3001 (UI)
    └── BLUE   (standby) ports 4000 (API) / 3000 (UI)
```

### Deploy Steps

```bash
# 1. Build and push new images
docker build -t mti-backend:$COMMIT_SHA -f backend/Dockerfile .
docker build -t mti-frontend:$COMMIT_SHA -f frontend/Dockerfile .
docker push mti-backend:$COMMIT_SHA
docker push mti-frontend:$COMMIT_SHA

# 2. Deploy to GREEN (inactive environment)
ssh deploy@production-server
cd /opt/mti
export IMAGE_TAG=$COMMIT_SHA
docker-compose -f docker-compose.prod.green.yml up -d

# 3. Smoke test GREEN
curl -sf https://app-green.mti.co.ke/api/health/ready

# 4. Run DB migrations (on GREEN before traffic cut-over)
docker exec mti-backend-green npx prisma migrate deploy

# 5. Switch load balancer to GREEN
nginx -s reload

# 6. Monitor for 5 minutes
watch -n5 'curl -s https://app.mti.co.ke/api/health/ready | jq .checks'

# 7. If issues: rollback to BLUE instantly
# Edit nginx upstream to point to BLUE, then reload
nginx -s reload
```

### Rollback

```bash
# Instant: switch Nginx upstream back to BLUE
docker exec mti-nginx sh -c "sed -i 's/backend-green/backend-blue/g' /etc/nginx/nginx.conf"
docker exec mti-nginx nginx -s reload
echo "Rollback complete – now serving BLUE"
```

---

## Database Migrations

```bash
# Never run in production without a backup
pg_dump $DATABASE_URL > backup-$(date +%Y%m%d-%H%M%S).sql

# Apply migration (idempotent)
npm --workspace=backend run db:migrate:prod

# Verify
psql $DATABASE_URL -c "\dt" | head -20
```

---

## Kubernetes Readiness / Liveness Probes

```yaml
# backend deployment.yaml
livenessProbe:
  httpGet:
    path: /api/health
    port: 4000
  initialDelaySeconds: 60
  periodSeconds: 30
  timeoutSeconds: 10
  failureThreshold: 3

readinessProbe:
  httpGet:
    path: /api/health/ready
    port: 4000
  initialDelaySeconds: 30
  periodSeconds: 10
  timeoutSeconds: 5
  failureThreshold: 3
```

---

## Monitoring Checklist

### Metrics to Watch

| Metric | Warning Threshold | Critical Threshold |
|---|---|---|
| API error rate (5xx) | > 1% | > 5% |
| Response time P99 | > 500 ms | > 2000 ms |
| DB connection pool usage | > 70% | > 90% |
| Redis memory usage | > 75% | > 90% |
| Daraja callback success rate | < 98% | < 95% |
| Overdue cron last run | > 5 hours ago | > 8 hours ago |
| Settlement reconciliation failures | > 0 | > 0 (immediate) |

### Log Aggregation (ELK Stack)

All services output structured JSON. Ship to Elasticsearch via Filebeat:

```yaml
# filebeat.yml
filebeat.inputs:
  - type: docker
    containers.ids: ['*']
    json.keys_under_root: true
    json.add_error_key: true

output.elasticsearch:
  hosts: ['${ELASTICSEARCH_NODE}']
  username: '${ELASTICSEARCH_USERNAME}'
  password: '${ELASTICSEARCH_PASSWORD}'
  index: 'mti-logs-%{+yyyy.MM.dd}'
```

### Key Log Queries (Kibana)

```
# All critical alerts
alert: true AND severity: critical

# Payment failures
category: PAYMENT_FAILURE

# Failed logins (security monitor)
action: USER_LOGIN_FAILED

# Slow queries (>500ms)
message: "Slow Prisma query" AND duration: >500

# Overdue credits flagged
action: TRADE_CREDIT_OVERDUE_FLAGGED
```

---

## Daraja Production Setup

```bash
# 1. Switch to production environment
DARAJA_ENVIRONMENT=production
DARAJA_BASE_URL=https://api.safaricom.co.ke

# 2. Register C2B callback URLs with Safaricom
curl -X POST https://api.safaricom.co.ke/mpesa/c2b/v1/registerurl \
  -H "Authorization: Bearer $DARAJA_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "ShortCode": "$DARAJA_C2B_SHORTCODE",
    "ResponseType": "Completed",
    "ConfirmationURL": "https://app.mti.co.ke/api/webhooks/daraja/c2b-confirmation",
    "ValidationURL": "https://app.mti.co.ke/api/webhooks/daraja/c2b-validation"
  }'

# Or via the admin portal:
# POST /admin-portal/config/DARAJA_C2B_SHORTCODE (set value)
# POST /api/daraja/register-c2b (trigger registration)

# 3. Configure Nginx IP allowlist for Safaricom IPs
# (in nginx.conf, restrict /api/webhooks to Safaricom IP ranges)
```

---

## Initial Admin Setup

```bash
# After first deployment, run the seed:
npm --workspace=backend run db:seed

# This creates:
# 1. Platform Revenue Wallet
# 2. Super-Admin account (email/password from env vars)
# 3. Global config defaults

# Change admin password immediately after first login
# Enable 2FA for admin account (required)
```

---

## Security Hardening (Production-Only)

```nginx
# nginx.conf additions for production

# Block Daraja webhooks to Safaricom IPs only
location /api/webhooks/daraja/ {
    allow 196.201.214.0/24;   # Safaricom Kenya
    allow 196.201.214.200;
    deny all;
    proxy_pass http://mti_backend;
}

# Strict rate limiting on admin portal
limit_req_zone $binary_remote_addr zone=admin:10m rate=10r/m;
location /admin-portal/ {
    limit_req zone=admin burst=5 nodelay;
    proxy_pass http://mti_backend;
}
```

---

## Cron Job Verification

```bash
# Verify cron jobs are running
docker exec mti-backend sh -c "pgrep -a node"

# Check cron ran in last 4 hours (overdue check)
psql $DATABASE_URL -c "
  SELECT created_at, action, metadata
  FROM audit_logs
  WHERE action = 'TRADE_CREDIT_OVERDUE_FLAGGED'
  ORDER BY created_at DESC
  LIMIT 5;
"

# Check reconciliation last ran (last 25 hours)
docker logs mti-backend | grep "Reconciliation complete" | tail -3
```

---

## Operational Runbook: Common Issues

### Payment Gateway Down
```
Symptom: DARAJA_TIMEOUT alerts, STK Push failures
Action:
1. Check https://developer.safaricom.co.ke for outages
2. Daraja webhooks will retry automatically
3. Pending settlements queue – will reconcile when gateway recovers
4. Alert users via admin broadcast if >10 min outage
```

### Redis Connection Lost
```
Symptom: SERVICE_DOWN alert for Redis, 500 errors on wallet endpoints
Action:
1. Check Redis health: redis-cli -a $REDIS_PASSWORD ping
2. Restart Redis container: docker restart mti-redis
3. Redis cache will self-populate on next requests (cold cache is OK)
4. Token blacklist is in Redis – users may need to re-login after restart
```

### DB Slow Queries
```
Symptom: Pino logs "Slow Prisma query detected" (>500ms)
Action:
1. Run: EXPLAIN ANALYZE <query> in psql
2. Check indexes: \d+ <table_name>
3. Most likely culprit: ledger_entries without wallet_id filter
4. Indexes defined in migration 0001 should cover all common queries
```

### Reconciliation Failure
```
Symptom: RECONCILIATION_FAIL Slack alert
Action:
1. DO NOT manually adjust wallet.balancePaisa
2. Identify discrepancy: GET /admin-portal/wallets/:userId/reconcile
3. Check ledger_entries for the wallet (look for missing/duplicate entries)
4. Most likely cause: webhook processed twice (check darajaWebhookLog.processed)
5. Fix: add missing ledger entries or mark duplicate as void
6. Re-run: POST /admin-portal/reconcile (manual trigger)
```
