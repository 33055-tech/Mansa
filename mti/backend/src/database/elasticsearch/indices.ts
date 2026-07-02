/**
 * MTI – Elasticsearch Index Setup
 *
 * Defines two indices:
 * 1. mti_users    – Searchable user directory (name, business, county, role)
 * 2. mti_credits  – Searchable trade credits (admin search)
 *
 * These are populated via Prisma event listeners / cron sync (Phase 8).
 */

import { Client } from '@elastic/elasticsearch';
import { env } from '../../config/env';
import { logger } from '../../config/logger';

export const elasticsearchClient = new Client({
  node: env.ELASTICSEARCH_NODE,
  auth: {
    username: env.ELASTICSEARCH_USERNAME,
    password: env.ELASTICSEARCH_PASSWORD,
  },
  tls: {
    rejectUnauthorized: env.NODE_ENV === 'production',
  },
});

// ── Index Names ───────────────────────────────────────────────
export const ES_INDICES = {
  USERS: 'mti_users',
  TRADE_CREDITS: 'mti_trade_credits',
} as const;

// ── Index Mappings ────────────────────────────────────────────

const userIndexMapping = {
  mappings: {
    properties: {
      id:           { type: 'keyword' as const },
      fullName:     { type: 'text' as const, analyzer: 'standard' },
      businessName: { type: 'text' as const, analyzer: 'standard' },
      email:        { type: 'keyword' as const },
      phoneNumber:  { type: 'keyword' as const },
      role:         { type: 'keyword' as const },
      status:       { type: 'keyword' as const },
      county:       { type: 'keyword' as const },
      mtiScore:     { type: 'integer' as const },
      createdAt:    { type: 'date' as const },
    },
  },
  settings: {
    number_of_shards: 1,
    number_of_replicas: 1,
  },
};

const tradeCreditIndexMapping = {
  mappings: {
    properties: {
      id:              { type: 'keyword' as const },
      retailerId:      { type: 'keyword' as const },
      retailerName:    { type: 'text' as const },
      wholesalerId:    { type: 'keyword' as const },
      wholesalerName:  { type: 'text' as const },
      status:          { type: 'keyword' as const },
      principalKes:    { type: 'float' as const },
      createdAt:       { type: 'date' as const },
      dueDate:         { type: 'date' as const },
      mpesaReceiptNumber: { type: 'keyword' as const },
    },
  },
  settings: {
    number_of_shards: 1,
    number_of_replicas: 1,
  },
};

/**
 * Create Elasticsearch indices if they don't already exist.
 * Called during application bootstrap (Phase 8 integration).
 */
export const ensureElasticsearchIndices = async (): Promise<void> => {
  try {
    // Users index
    const usersExists = await elasticsearchClient.indices.exists({
      index: ES_INDICES.USERS,
    });

    if (!usersExists) {
      await elasticsearchClient.indices.create({
        index: ES_INDICES.USERS,
        ...userIndexMapping,
      });
      logger.info({ index: ES_INDICES.USERS }, 'Elasticsearch index created');
    }

    // Trade Credits index
    const creditsExists = await elasticsearchClient.indices.exists({
      index: ES_INDICES.TRADE_CREDITS,
    });

    if (!creditsExists) {
      await elasticsearchClient.indices.create({
        index: ES_INDICES.TRADE_CREDITS,
        ...tradeCreditIndexMapping,
      });
      logger.info({ index: ES_INDICES.TRADE_CREDITS }, 'Elasticsearch index created');
    }

    logger.info('Elasticsearch indices ready');
  } catch (err) {
    logger.error({ err }, 'Failed to ensure Elasticsearch indices');
    throw err;
  }
};

/**
 * Index or update a user document in Elasticsearch.
 * Called whenever a user record changes (Phase 8).
 */
export const indexUser = async (user: {
  id: string;
  fullName: string;
  businessName: string;
  email: string;
  phoneNumber: string;
  role: string;
  status: string;
  county: string;
  mtiScore: number;
  createdAt: Date;
}): Promise<void> => {
  await elasticsearchClient.index({
    index: ES_INDICES.USERS,
    id: user.id,
    document: user,
  });
};

/**
 * Global search across users.
 * Used by the Admin Portal search bar (Phase 8).
 */
export const searchUsers = async (
  query: string,
  filters?: { role?: string; county?: string; status?: string },
  from = 0,
  size = 20,
): Promise<{ hits: unknown[]; total: number }> => {
  const must: any[] = [
    {
      multi_match: {
        query,
        fields: ['fullName^2', 'businessName^2', 'email', 'phoneNumber'],
        fuzziness: 'AUTO',
      },
    },
  ];

  const filter: any[] = [];
  if (filters?.role)   filter.push({ term: { role: filters.role } });
  if (filters?.county) filter.push({ term: { county: filters.county } });
  if (filters?.status) filter.push({ term: { status: filters.status } });

  const response = await elasticsearchClient.search({
    index: ES_INDICES.USERS,
    from,
    size,
    query: {
      bool: { must, filter },
    },
  });

  return {
    hits: response.hits.hits.map((h) => h._source),
    total: typeof response.hits.total === 'number'
      ? response.hits.total
      : response.hits.total?.value ?? 0,
  };
};
