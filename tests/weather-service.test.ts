import assert from "node:assert/strict";
import test from "node:test";
import { LocationNotFoundError, UpstreamError, ValidationError } from "../src/application/errors.ts";
import type { WeatherProvider } from "../src/application/ports.ts";
import { WeatherService } from "../src/application/weather-service.ts";
import type { Location, WeatherReport } from "../src/domain/weather.ts";
import { describeWeatherCode } from "../src/domain/weather.ts";
import { MemoryCache } from "../src/infrastructure/memory-cache.ts";

const hangzhou: Location = {
  id: 1,
  name: "杭州",
  country: "中国",
  admin1: "浙江",
  latitude: 30.29365,
  longitude: 120.16142,
  timezone: "Asia/Shanghai",
};

function createReport(location: Location): WeatherReport {
  return {
    location,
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
}

test("describeWeatherCode maps known code and falls back for unknown code", () => {
  assert.equal(describeWeatherCode(0).label, "晴");
  assert.equal(describeWeatherCode(95).icon, "⛈️");
  assert.equal(describeWeatherCode(1234).label, "未知");
});

test("WeatherService rejects empty city", async () => {
  const service = new WeatherService({
    provider: {
      searchLocations: async () => [],
      reverseGeocode: async () => null,
      fetchReport: async () => {
        throw new Error("should not be called");
      },
    },
    cache: new MemoryCache(),
    cacheTtlMs: 1000,
  });

  await assert.rejects(() => service.getWeatherByCity("   "), ValidationError);
});

test("WeatherService throws LocationNotFoundError when provider finds nothing", async () => {
  const service = new WeatherService({
    provider: {
      searchLocations: async () => [],
      reverseGeocode: async () => null,
      fetchReport: async () => {
        throw new Error("should not be called");
      },
    },
    cache: new MemoryCache(),
    cacheTtlMs: 1000,
  });

  await assert.rejects(() => service.getWeatherByCity("不存在"), LocationNotFoundError);
});

test("WeatherService caches forecast reports by coordinates", async () => {
  let reportCalls = 0;
  let searchCalls = 0;
  const provider: WeatherProvider = {
    searchLocations: async () => {
      searchCalls += 1;
      return [hangzhou];
    },
    reverseGeocode: async () => null,
    fetchReport: async (location) => {
      reportCalls += 1;
      return createReport(location);
    },
  };
  const service = new WeatherService({
    provider,
    cache: new MemoryCache(),
    cacheTtlMs: 60_000,
  });

  const first = await service.getWeatherByCity("  杭州  ");
  const second = await service.getWeatherByCity("杭州");

  assert.equal(first.location.name, "杭州");
  assert.equal(second, first);
  assert.equal(reportCalls, 1);
  assert.equal(searchCalls, 2);
});

test("WeatherService reverse geocodes coordinates into a city", async () => {
  let reportCalls = 0;
  let reverseCalls = 0;
  let requestedLocation: Location | undefined;
  const provider: WeatherProvider = {
    searchLocations: async () => {
      throw new Error("should not be called");
    },
    reverseGeocode: async (latitude, longitude) => {
      reverseCalls += 1;
      return {
        id: 0,
        name: "杭州市",
        country: "中华人民共和国",
        admin1: "浙江省",
        latitude,
        longitude,
        timezone: "UTC",
      };
    },
    fetchReport: async (location) => {
      reportCalls += 1;
      requestedLocation = location;
      return createReport({ ...location, timezone: "Asia/Shanghai" });
    },
  };
  const service = new WeatherService({
    provider,
    cache: new MemoryCache(),
    cacheTtlMs: 60_000,
  });

  const first = await service.getWeatherByCoordinates("30.2936", "120.1614");
  const second = await service.getWeatherByCoordinates(30.2936, 120.1614);

  assert.equal(first.location.name, "杭州市");
  assert.equal(first.location.admin1, "浙江省");
  assert.equal(first.location.country, "中华人民共和国");
  assert.equal(first.location.latitude, 30.2936);
  assert.equal(first.location.longitude, 120.1614);
  assert.equal(first.location.timezone, "Asia/Shanghai");
  assert.equal(requestedLocation?.name, "杭州市");
  assert.equal(second, first);
  assert.equal(reportCalls, 1);
  assert.equal(reverseCalls, 1);
});

test("WeatherService falls back to current location when reverse geocoding fails", async () => {
  for (const reverseGeocode of [
    async () => null,
    async () => {
      throw new UpstreamError("reverse geocoding failed");
    },
  ]) {
    const provider: WeatherProvider = {
      searchLocations: async () => [],
      reverseGeocode,
      fetchReport: async (location) => createReport(location),
    };
    const service = new WeatherService({
      provider,
      cache: new MemoryCache(),
      cacheTtlMs: 60_000,
    });

    const report = await service.getWeatherByCoordinates(30.2936, 120.1614);

    assert.equal(report.location.name, "当前位置");
    assert.equal(report.location.latitude, 30.2936);
    assert.equal(report.location.longitude, 120.1614);
  }
});

test("WeatherService rejects invalid or missing coordinates", async () => {
  const service = new WeatherService({
    provider: {
      searchLocations: async () => [],
      reverseGeocode: async () => null,
      fetchReport: async () => {
        throw new Error("should not be called");
      },
    },
    cache: new MemoryCache(),
    cacheTtlMs: 1000,
  });

  const invalidCases: Array<[string | number, string | number]> = [
    ["", "120"],
    ["30", ""],
    ["abc", "120"],
    ["30", "xyz"],
    [91, 120],
    [-91, 120],
    [30, 181],
    [30, -181],
    [Number.NaN, 120],
  ];
  for (const [latitude, longitude] of invalidCases) {
    await assert.rejects(
      () => service.getWeatherByCoordinates(latitude, longitude),
      ValidationError,
    );
  }
});

test("MemoryCache expires values and evicts least recently used entries", () => {
  let now = 0;
  const cache = new MemoryCache({ maxEntries: 2, now: () => now });

  cache.set("a", 1, 100);
  cache.set("b", 2, 100);
  assert.equal(cache.get("a"), 1);
  cache.set("c", 3, 100);
  assert.equal(cache.get("b"), undefined);
  assert.equal(cache.get("a"), 1);

  now = 101;
  assert.equal(cache.get("a"), undefined);
});
