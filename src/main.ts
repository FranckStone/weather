import process from "node:process";
import { fileURLToPath } from "node:url";
import { WeatherService } from "./application/weather-service.ts";
import { loadConfig } from "./config.ts";
import { MemoryCache } from "./infrastructure/memory-cache.ts";
import { OpenMeteoProvider } from "./infrastructure/open-meteo-provider.ts";
import { createWeatherServer } from "./interfaces/http-server.ts";

const config = loadConfig();
const provider = new OpenMeteoProvider({ timeoutMs: config.upstreamTimeoutMs });
const cache = new MemoryCache();
const service = new WeatherService({
  provider,
  cache,
  cacheTtlMs: config.cacheTtlMs,
});

const webRoot = fileURLToPath(new URL("./web", import.meta.url));
const server = createWeatherServer({ service, webRoot });

server.listen(config.port, config.host, () => {
  console.log(`Weather app is running at http://${config.host}:${config.port}`);
});

function shutdown(): void {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 3000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
