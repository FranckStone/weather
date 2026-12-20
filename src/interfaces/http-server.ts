import { randomUUID } from "node:crypto";
import { watch, type FSWatcher } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import { LocationNotFoundError, UpstreamError, ValidationError } from "../application/errors.ts";
import type { WeatherReport } from "../domain/weather.ts";

export interface WeatherServiceLike {
  getWeatherByCity(city: string): Promise<WeatherReport>;
  getWeatherByCoordinates(latitude: string | number, longitude: string | number): Promise<WeatherReport>;
}

export interface ServerOptions {
  service: WeatherServiceLike;
  webRoot: string;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(payload);
}

function sendText(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

function errorPayload(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}

async function serveStatic(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  webRoot: string,
): Promise<void> {
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const root = path.resolve(webRoot);
  const filePath = path.resolve(root, relative);
  if (filePath !== root && !filePath.startsWith(root + path.sep)) {
    sendText(res, 403, "Forbidden");
    return;
  }

  try {
    const content = await readFile(filePath);
    const contentType = MIME_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream";
    res.writeHead(200, {
      "content-type": contentType,
      "content-length": content.byteLength,
      "cache-control": "no-cache",
      "x-content-type-options": "nosniff",
    });
    res.end(req.method === "HEAD" ? undefined : content);
  } catch {
    sendText(res, 404, "Not Found");
  }
}

export function createWeatherServer(options: ServerOptions): Server {
  const { service, webRoot } = options;
  const bootId = randomUUID();
  const clients = new Set<ServerResponse>();
  let watcher: FSWatcher | null = null;
  let reloadTimer: NodeJS.Timeout | null = null;
  let heartbeat: NodeJS.Timeout | null = null;

  const broadcastReload = (): void => {
    const stamp = String(Date.now());
    for (const client of clients) {
      if (!client.writableEnded && !client.destroyed) {
        client.write(`event: reload\ndata: ${stamp}\n\n`);
      }
    }
  };

  const scheduleReload = (): void => {
    if (reloadTimer) clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      reloadTimer = null;
      broadcastReload();
    }, 80);
    reloadTimer.unref();
  };

  try {
    watcher = watch(webRoot, { recursive: true }, () => scheduleReload());
    watcher.on("error", () => {});
  } catch {
    watcher = null;
  }

  heartbeat = setInterval(() => {
    for (const client of clients) {
      if (!client.writableEnded && !client.destroyed) {
        client.write(": ping\n\n");
      }
    }
  }, 15_000);
  heartbeat.unref();

  const server = createServer(async (req, res) => {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", "http://localhost");

    if (url.pathname === "/api/events") {
      if (method !== "GET") {
        sendJson(res, 405, errorPayload("METHOD_NOT_ALLOWED", "仅支持 GET"));
        return;
      }
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
        "x-content-type-options": "nosniff",
      });
      res.flushHeaders();
      res.write(`event: hello\ndata: ${bootId}\n\n`);
      clients.add(res);
      res.on("close", () => {
        clients.delete(res);
      });
      return;
    }

    if (url.pathname === "/api/health") {
      if (method !== "GET") {
        sendJson(res, 405, errorPayload("METHOD_NOT_ALLOWED", "仅支持 GET"));
        return;
      }
      sendJson(res, 200, { status: "ok" });
      return;
    }

    if (url.pathname === "/api/weather") {
      if (method !== "GET") {
        sendJson(res, 405, errorPayload("METHOD_NOT_ALLOWED", "仅支持 GET"));
        return;
      }
      try {
        const hasCoordinates = url.searchParams.has("lat") || url.searchParams.has("lon");
        const report = hasCoordinates
          ? await service.getWeatherByCoordinates(
              url.searchParams.get("lat") ?? "",
              url.searchParams.get("lon") ?? "",
            )
          : await service.getWeatherByCity(url.searchParams.get("city") ?? "");
        sendJson(res, 200, report);
      } catch (error) {
        if (error instanceof ValidationError) {
          sendJson(res, 400, errorPayload("VALIDATION_ERROR", error.message));
        } else if (error instanceof LocationNotFoundError) {
          sendJson(res, 404, errorPayload("LOCATION_NOT_FOUND", error.message));
        } else if (error instanceof UpstreamError) {
          sendJson(res, 502, errorPayload("UPSTREAM_ERROR", error.message));
        } else {
          console.error("Unexpected request error:", error);
          sendJson(res, 500, errorPayload("INTERNAL_ERROR", "服务器内部错误"));
        }
      }
      return;
    }

    if (url.pathname.startsWith("/api/")) {
      sendJson(res, 404, errorPayload("NOT_FOUND", "接口不存在"));
      return;
    }

    if (method !== "GET" && method !== "HEAD") {
      sendText(res, 405, "Method Not Allowed");
      return;
    }
    await serveStatic(req, res, url.pathname, webRoot);
  });

  server.on("close", () => {
    watcher?.close();
    if (reloadTimer) clearTimeout(reloadTimer);
    if (heartbeat) clearInterval(heartbeat);
    for (const client of clients) client.end();
    clients.clear();
  });

  return server;
}
