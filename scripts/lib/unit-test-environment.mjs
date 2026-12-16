const exactNames = new Set([
  "ALLOW_SEARCH_INDEXING",
  "CRON_SECRET",
  "DATABASE_PROVIDER",
  "FOOTBALL_FIXED_DATE_UTC",
  "FOOTBALL_PERSISTENCE_ENABLED",
  "FOOTBALL_QUOTA_SCOPE",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "MARIADB_ISOLATED_DATABASE",
  "NEXT_PUBLIC_SITE_URL",
  "SITE_URL",
  "SQL_DATABASE_ENGINE",
  "INSTANCE_CONNECTION_NAME",
  "INSTANCE_UNIX_SOCKET",
  "K_SERVICE",
]);

const prefixes = [
  "API_FOOTBALL_",
  "API_SPORTS_",
  "CLOUD_RUN_",
  "CLOUD_SQL_",
  "FOOTBALL_",
  "GOOGLE_CLOUD_",
  "HOSTINGER_SYNTHETIC_PROVIDER_",
  "MARIADB_HOSTED_STAGING_",
  "MYSQL_",
  "NEXT_PUBLIC_SUPABASE_",
  "SUPABASE_",
  "STAGING_BASIC_AUTH_",
  "SYNTHETIC_PROVIDER_",
];

export function sanitizedUnitTestEnvironment(source = process.env) {
  return Object.fromEntries(Object.entries(source).filter(([name]) =>
    !exactNames.has(name) && !prefixes.some((prefix) => name.startsWith(prefix))
  ));
}
