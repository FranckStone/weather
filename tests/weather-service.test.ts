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
  population: 11_936_010,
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

test("WeatherService picks the most populous match instead of the first one", async () => {
  const heilongjiangDatong: Location = {
    id: 2,
    name: "大同",
    country: "中国",
    admin1: "黑龙江",
    latitude: 46.03709,
    longitude: 124.80603,
    timezone: "Asia/Shanghai",
  };
  const shanxiDatong: Location = {
    id: 3,
    name: "大同市",
    country: "中国",
    admin1: "山西",
    latitude: 40.09361,
    longitude: 113.29139,
    timezone: "Asia/Shanghai",
    population: 1_850_000,
  };
  const service = new WeatherService({
    provider: {
      searchLocations: async () => [heilongjiangDatong, shanxiDatong],
      reverseGeocode: async () => null,
      fetchReport: async (location) => createReport(location),
    },
    cache: new MemoryCache(),
    cacheTtlMs: 1000,
  });

  const report = await service.getWeatherByCity("大同");

  assert.equal(report.location.admin1, "山西");
});

test("WeatherService retries with 市 suffix when plain name only matches small places", async () => {
  const queries: string[] = [];
  const township: Location = {
    id: 2,
    name: "大同",
    country: "中国",
    admin1: "黑龙江",
    admin2: "大庆市",
    latitude: 46.03709,
    longitude: 124.80603,
    timezone: "Asia/Shanghai",
  };
  const shanxiDatong: Location = {
    id: 3,
    name: "大同市",
    country: "中国",
    admin1: "山西",
    latitude: 40.09361,
    longitude: 113.29139,
    timezone: "Asia/Shanghai",
    population: 3_105_591,
  };
  const service = new WeatherService({
    provider: {
      searchLocations: async (query) => {
        queries.push(query);
        return query === "大同市" ? [shanxiDatong] : [township];
      },
      reverseGeocode: async () => null,
      fetchReport: async (location) => createReport(location),
    },
    cache: new MemoryCache(),
    cacheTtlMs: 1000,
  });

  const report = await service.getWeatherByCity("大同");

  assert.equal(report.location.admin1, "山西");
  assert.deepEqual(queries, ["大同", "大同市"]);
});

test("WeatherService converts traditional Chinese city names to simplified", async () => {
  const queries: string[] = [];
  const qingdao: Location = {
    id: 4,
    name: "青岛市",
    country: "中国",
    admin1: "山东",
    latitude: 36.06488,
    longitude: 120.38042,
    timezone: "Asia/Shanghai",
    population: 7_172_451,
  };
  const service = new WeatherService({
    provider: {
      searchLocations: async (query) => {
        queries.push(query);
        return query === "青岛市" ? [qingdao] : [];
      },
      reverseGeocode: async () => null,
      fetchReport: async (location) => createReport(location),
    },
    cache: new MemoryCache(),
    cacheTtlMs: 1000,
  });

  const report = await service.getWeatherByCity("青島市");

  assert.equal(report.location.admin1, "山东");
  assert.deepEqual(queries, ["青岛市"]);
});

test("WeatherService falls back to the original spelling when simplified has no match", async () => {
  const queries: string[] = [];
  const taichung: Location = {
    id: 5,
    name: "臺中市",
    country: "台湾",
    admin1: "臺灣省",
    latitude: 24.14774,
    longitude: 120.67362,
    timezone: "Asia/Taipei",
    population: 2_850_285,
  };
  const service = new WeatherService({
    provider: {
      searchLocations: async (query) => {
        queries.push(query);
        return query === "臺中市" ? [taichung] : [];
      },
      reverseGeocode: async () => null,
      fetchReport: async (location) => createReport(location),
    },
    cache: new MemoryCache(),
    cacheTtlMs: 1000,
  });

  const report = await service.getWeatherByCity("臺中市");

  assert.equal(report.location.name, "臺中市");
  assert.deepEqual(queries, ["台中市", "臺中市"]);
});

test("WeatherService does not retry when the plain name already matches a large city", async () => {
  const queries: string[] = [];
  const service = new WeatherService({
    provider: {
      searchLocations: async (query) => {
        queries.push(query);
        return [hangzhou];
      },
      reverseGeocode: async () => null,
      fetchReport: async (location) => createReport(location),
    },
    cache: new MemoryCache(),
    cacheTtlMs: 1000,
  });

  await service.getWeatherByCity("杭州");

  assert.deepEqual(queries, ["杭州"]);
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
