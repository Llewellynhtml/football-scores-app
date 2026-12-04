export type LogFields = Record<string, string | number | boolean | null | undefined>;

const forbiddenKeyPattern = /password|secret|credential|authorization|api[_-]?key|connection[_-]?string|token|cookie|private[_-]?key|database[_-]?url|dsn/i;
const sensitiveValuePatterns = [
  /\b(?:mysql|mariadb|postgres(?:ql)?|mongodb(?:\+srv)?|redis):\/\/[^\s]+/gi,
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /\b(?:gcp-development-synthetic|hostinger-staging-synthetic)-[A-Za-z0-9._-]+/gi,
  /\bx-apisports-key\s*[:=]\s*[^\s,;]+/gi,
];

function sanitizeValue(value: string): string {
  let result = value;
  for (const pattern of sensitiveValuePatterns) {
    result = result.replace(pattern, "[REDACTED]");
  }
  return result;
}

export function sanitizeLogFields(fields: LogFields = {}): Record<string, string | number | boolean> {
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (forbiddenKeyPattern.test(key)) continue;
    if (value === null || value === undefined || typeof value === "object") continue;
    safe[key] = typeof value === "string" ? sanitizeValue(value) : value;
  }
  return safe;
}

export function formatStructuredLog(level: "info" | "warn" | "error", event: string, fields: LogFields = {}) {
  return JSON.stringify({
    severity: level.toUpperCase(),
    event,
    ...sanitizeLogFields(fields),
    timestamp: new Date().toISOString(),
  });
}

export function structuredLog(level: "info" | "warn" | "error", event: string, fields: LogFields = {}) {
  const record = formatStructuredLog(level, event, fields);
  (level === "error" ? console.error : level === "warn" ? console.warn : console.info)(record);
}
