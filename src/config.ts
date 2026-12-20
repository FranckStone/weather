export interface AppConfig {
  port: number;
  host: string;
  cacheTtlMs: number;
  upstreamTimeoutMs: number;
}

function readPositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  return {
    port: readPositiveInt(env.PORT, 3000),
    host: env.HOST ?? "127.0.0.1",
    cacheTtlMs: readPositiveInt(env.CACHE_TTL_MS, 10 * 60 * 1000),
    upstreamTimeoutMs: readPositiveInt(env.UPSTREAM_TIMEOUT_MS, 8000),
  };
}
