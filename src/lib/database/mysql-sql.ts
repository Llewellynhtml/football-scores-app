import type { SqlDatabaseEngine } from "@/lib/database/mysql-engine";

export function leaseUpsertSql(engine: SqlDatabaseEngine) {
  if (engine === "mysql")
    return `INSERT INTO football_cache_leases (cache_key, owner_token, acquired_at, lease_expires_at)
    VALUES (?, ?, UTC_TIMESTAMP(6), TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP(6))) AS incoming
    ON DUPLICATE KEY UPDATE
      owner_token=IF(football_cache_leases.lease_expires_at<=UTC_TIMESTAMP(6),incoming.owner_token,football_cache_leases.owner_token),
      acquired_at=IF(football_cache_leases.lease_expires_at<=UTC_TIMESTAMP(6),incoming.acquired_at,football_cache_leases.acquired_at),
      lease_expires_at=IF(football_cache_leases.lease_expires_at<=UTC_TIMESTAMP(6),incoming.lease_expires_at,football_cache_leases.lease_expires_at)`;
  return `INSERT INTO football_cache_leases (cache_key, owner_token, acquired_at, lease_expires_at)
    VALUES (?, ?, UTC_TIMESTAMP(6), TIMESTAMPADD(SECOND, ?, UTC_TIMESTAMP(6)))
    ON DUPLICATE KEY UPDATE
      owner_token=IF(lease_expires_at<=UTC_TIMESTAMP(6),VALUES(owner_token),owner_token),
      acquired_at=IF(lease_expires_at<=UTC_TIMESTAMP(6),VALUES(acquired_at),acquired_at),
      lease_expires_at=IF(lease_expires_at<=UTC_TIMESTAMP(6),VALUES(lease_expires_at),lease_expires_at)`;
}
export function cacheUpsertSql(engine: SqlDatabaseEngine) {
  if (engine === "mysql")
    return `INSERT INTO football_provider_cache (cache_key,payload,expires_at,stale_until,updated_at)
    VALUES (?,?,?,?,UTC_TIMESTAMP(6)) AS incoming
    ON DUPLICATE KEY UPDATE payload=incoming.payload,expires_at=incoming.expires_at,stale_until=incoming.stale_until,updated_at=incoming.updated_at`;
  return `INSERT INTO football_provider_cache (cache_key,payload,expires_at,stale_until,updated_at)
    VALUES (?,?,?,?,UTC_TIMESTAMP(6))
    ON DUPLICATE KEY UPDATE payload=VALUES(payload),expires_at=VALUES(expires_at),stale_until=VALUES(stale_until),updated_at=VALUES(updated_at)`;
}

export function usageUpsertSql(engine: SqlDatabaseEngine) {
  const prefix = `INSERT INTO football_api_usage_daily
    (quota_scope,day,outbound_calls,failed_calls,successful_responses,http_errors,provider_errors,network_errors,timeouts,provider_limit,provider_remaining,provider_minute_limit,provider_minute_remaining,last_call_at,quota_observed_at)
    VALUES (?,?,1,?,?,?,?,?,?,?,?,?,?,?,?)`;
  if (engine === "mysql")
    return `${prefix} AS incoming
    ON DUPLICATE KEY UPDATE
    outbound_calls=football_api_usage_daily.outbound_calls+1,
    failed_calls=football_api_usage_daily.failed_calls+incoming.failed_calls,
    successful_responses=football_api_usage_daily.successful_responses+incoming.successful_responses,
    http_errors=football_api_usage_daily.http_errors+incoming.http_errors,
    provider_errors=football_api_usage_daily.provider_errors+incoming.provider_errors,
    network_errors=football_api_usage_daily.network_errors+incoming.network_errors,
    timeouts=football_api_usage_daily.timeouts+incoming.timeouts,
    provider_limit=IF(incoming.quota_observed_at IS NOT NULL AND (football_api_usage_daily.quota_observed_at IS NULL OR incoming.quota_observed_at>=football_api_usage_daily.quota_observed_at),COALESCE(incoming.provider_limit,football_api_usage_daily.provider_limit),football_api_usage_daily.provider_limit),
    provider_remaining=IF(incoming.quota_observed_at IS NOT NULL AND (football_api_usage_daily.quota_observed_at IS NULL OR incoming.quota_observed_at>=football_api_usage_daily.quota_observed_at),COALESCE(incoming.provider_remaining,football_api_usage_daily.provider_remaining),football_api_usage_daily.provider_remaining),
    provider_minute_limit=IF(incoming.quota_observed_at IS NOT NULL AND (football_api_usage_daily.quota_observed_at IS NULL OR incoming.quota_observed_at>=football_api_usage_daily.quota_observed_at),COALESCE(incoming.provider_minute_limit,football_api_usage_daily.provider_minute_limit),football_api_usage_daily.provider_minute_limit),
    provider_minute_remaining=IF(incoming.quota_observed_at IS NOT NULL AND (football_api_usage_daily.quota_observed_at IS NULL OR incoming.quota_observed_at>=football_api_usage_daily.quota_observed_at),COALESCE(incoming.provider_minute_remaining,football_api_usage_daily.provider_minute_remaining),football_api_usage_daily.provider_minute_remaining),
    quota_observed_at=IF(incoming.quota_observed_at IS NULL,football_api_usage_daily.quota_observed_at,GREATEST(COALESCE(football_api_usage_daily.quota_observed_at,incoming.quota_observed_at),incoming.quota_observed_at)),
    last_call_at=GREATEST(football_api_usage_daily.last_call_at,incoming.last_call_at)`;
  return `${prefix}
    ON DUPLICATE KEY UPDATE outbound_calls=outbound_calls+1,failed_calls=failed_calls+VALUES(failed_calls),successful_responses=successful_responses+VALUES(successful_responses),
    http_errors=http_errors+VALUES(http_errors),provider_errors=provider_errors+VALUES(provider_errors),network_errors=network_errors+VALUES(network_errors),timeouts=timeouts+VALUES(timeouts),
    provider_limit=IF(VALUES(quota_observed_at) IS NOT NULL AND (quota_observed_at IS NULL OR VALUES(quota_observed_at)>=quota_observed_at),COALESCE(VALUES(provider_limit),provider_limit),provider_limit),
    provider_remaining=IF(VALUES(quota_observed_at) IS NOT NULL AND (quota_observed_at IS NULL OR VALUES(quota_observed_at)>=quota_observed_at),COALESCE(VALUES(provider_remaining),provider_remaining),provider_remaining),
    provider_minute_limit=IF(VALUES(quota_observed_at) IS NOT NULL AND (quota_observed_at IS NULL OR VALUES(quota_observed_at)>=quota_observed_at),COALESCE(VALUES(provider_minute_limit),provider_minute_limit),provider_minute_limit),
    provider_minute_remaining=IF(VALUES(quota_observed_at) IS NOT NULL AND (quota_observed_at IS NULL OR VALUES(quota_observed_at)>=quota_observed_at),COALESCE(VALUES(provider_minute_remaining),provider_minute_remaining),provider_minute_remaining),
    quota_observed_at=IF(VALUES(quota_observed_at) IS NULL,quota_observed_at,GREATEST(COALESCE(quota_observed_at,VALUES(quota_observed_at)),VALUES(quota_observed_at))),last_call_at=GREATEST(last_call_at,VALUES(last_call_at))`;
}

// Dialect selection is configuration-driven so MariaDB and MySQL semantics stay isolated.
