import { sql } from 'kysely'
import type { LogicalMigration } from './plan.js'

// 只改能力标识，保留 owner、凭据 ID、密文和启用状态。
export const imageSearch = {
  id: '0095_image_search',
  targets: ['postgres'],
  prerequisites: ['user_provider_credentials', 'user_provider_bindings'],
  build: db => [
    { compile: () => sql`UPDATE user_provider_credentials SET capability='image_search' WHERE capability='similar_image_search'`.compile(db) },
    { compile: () => sql`UPDATE user_provider_bindings SET capability='image_search' WHERE capability='similar_image_search'`.compile(db) },
  ],
} as const satisfies LogicalMigration
