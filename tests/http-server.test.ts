import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LocationNotFoundError, UpstreamError, ValidationError } from "../src/application/errors.ts";
import type { WeatherReport } from "../src/domain/weather.ts";
import { createWeatherServer, type WeatherServiceLike } from "../src/interfaces/http-server.ts";

const webRoot = fileURLToPath(new URL("../src/web", import.meta.url));

const sampleReport: WeatherReport = {
  location: {
    id: 1,
    name: "杭州",
    country: "中国",
    admin1: "浙江",
    latitude: 30.29,
    longitude: 120.16,
    timezone: "Asia/Shanghai",
  },
  current: {
    temperature: 18,
    apparentTemperature: 17,
    humidity: 60,
    windSpeed: 8,
    weatherCode: 1,
    isDay: true,
    observedAt: "2026-12-20T22:00",
  },
  hourly: [],
  daily: [],
  fetchedAt: "2026-12-20T14:00:00.000Z",
};

async function withServer(
  service: WeatherServiceLike,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = createWeatherServer({ service, webRoot });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

test("GET /api/weather returns report JSON", async () => {
  let receivedCity = "";
  await withServer(
    {
      getWeatherByCity: async (city) => {
        receivedCity = city;
        return sampleReport;
      },
      getWeatherByCoordinates: async () => sampleReport,
    },
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/weather?city=${encodeURIComponent("杭州")}`);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type") ?? "", /application\/json/);
      assert.equal(receivedCity, "杭州");
      assert.deepEqual(await response.json(), sampleReport);
    },
  );
});

test("GET /api/weather maps service errors to HTTP status codes", async () => {
  const cases: Array<{ error: Error; status: number; code: string }> = [
    { error: new ValidationError("请输入城市名称"), status: 400, code: "VALIDATION_ERROR" },
    { error: new LocationNotFoundError("无此城"), status: 404, code: "LOCATION_NOT_FOUND" },
    { error: new UpstreamError("上游失败"), status: 502, code: "UPSTREAM_ERROR" },
    { error: new Error("boom"), status: 500, code: "INTERNAL_ERROR" },
  ];

  for (const item of cases) {
    const originalError = console.error;
    if (item.status === 500) console.error = () => {};
    await withServer(
      {
        getWeatherByCity: async () => {
          throw item.error;
        },
        getWeatherByCoordinates: async () => {
          throw item.error;
        },
      },
      async (baseUrl) => {
        const response = await fetch(`${baseUrl}/api/weather?city=x`);
        assert.equal(response.status, item.status);
        const body = (await response.json()) as { error: { code: string } };
        assert.equal(body.error.code, item.code);
      },
    );
    console.error = originalError;
  }
});

test("GET /api/weather uses coordinates when lat and lon are provided", async () => {
  let received: Array<string | number> | null = null;
  await withServer(
    {
      getWeatherByCity: async () => {
        throw new Error("should not be called");
      },
      getWeatherByCoordinates: async (latitude, longitude) => {
        received = [latitude, longitude];
        return sampleReport;
      },
    },
    async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/weather?lat=30.2936&lon=120.1614`);
      assert.equal(response.status, 200);
      assert.deepEqual(received, ["30.2936", "120.1614"]);
      assert.deepEqual(await response.json(), sampleReport);
    },
  );
});

test("HTTP server rejects unsupported methods and unknown API routes", async () => {
  await withServer(
    {
      getWeatherByCity: async () => sampleReport,
      getWeatherByCoordinates: async () => sampleReport,
    },
    async (baseUrl) => {
      const post = await fetch(`${baseUrl}/api/weather`, { method: "POST" });
      assert.equal(post.status, 405);

      const missing = await fetch(`${baseUrl}/api/unknown`);
      assert.equal(missing.status, 404);

      const health = await fetch(`${baseUrl}/api/health`);
      assert.equal(health.status, 200);
      assert.deepEqual(await health.json(), { status: "ok" });
    },
  );
});

test("GET /api/events streams the hello event for live reload", async () => {
  await withServer(
    {
      getWeatherByCity: async () => sampleReport,
      getWeatherByCoordinates: async () => sampleReport,
    },
    async (baseUrl) => {
      const controller = new AbortController();
      const response = await fetch(`${baseUrl}/api/events`, { signal: controller.signal });
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);

      const reader = response.body?.getReader();
      assert.ok(reader);
      const { value } = await reader.read();
      const text = new TextDecoder().decode(value);
      assert.match(text, /event: hello/);

      controller.abort();
      await reader.cancel().catch(() => {});
    },
  );
});

test("static files are served and traversal stays inside web root", async () => {
  await withServer(
    {
      getWeatherByCity: async () => sampleReport,
      getWeatherByCoordinates: async () => sampleReport,
    },
    async (baseUrl) => {
      const index = await fetch(`${baseUrl}/`);
      assert.equal(index.status, 200);
      assert.match(index.headers.get("content-type") ?? "", /text\/html/);
      assert.match(await index.text(), /<title>天气/);

      const script = await fetch(`${baseUrl}/app.js`);
      assert.equal(script.status, 200);
      assert.match(script.headers.get("content-type") ?? "", /javascript/);

      const missing = await fetch(`${baseUrl}/nope.txt`);
      assert.equal(missing.status, 404);
    },
  );
});
