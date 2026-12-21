import assert from "node:assert/strict";
import test from "node:test";
import { UpstreamError } from "../src/application/errors.ts";
import type { Location } from "../src/domain/weather.ts";
import { OpenMeteoProvider } from "../src/infrastructure/open-meteo-provider.ts";

const location: Location = {
  id: 1,
  name: "杭州",
  country: "中国",
  admin1: "浙江",
  latitude: 30.29365,
  longitude: 120.16142,
  timezone: "Asia/Shanghai",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("searchLocations calls geocoding API and maps results", async () => {
  let requestedUrl = "";
  const provider = new OpenMeteoProvider({
    fetch: async (input) => {
      requestedUrl = String(input);
      return jsonResponse({
        results: [
          {
            id: 1808926,
            name: "杭州",
            latitude: 30.29365,
            longitude: 120.16142,
            country: "中国",
            admin1: "浙江",
            timezone: "Asia/Shanghai",
            population: 1800000,
          },
          { name: "", latitude: 0, longitude: 0 },
        ],
      });
    },
  });

  const locations = await provider.searchLocations("杭州");

  const url = new URL(requestedUrl);
  assert.equal(url.origin + url.pathname, "https://geocoding-api.open-meteo.com/v1/search");
  assert.equal(url.searchParams.get("name"), "杭州");
  assert.equal(url.searchParams.get("language"), "zh");
  assert.equal(locations.length, 1);
  assert.deepEqual(locations[0], { ...location, id: 1808926, population: 1800000 });
});

test("fetchReport parses current, 24-hour and 7-day forecast", async () => {
  const times = Array.from({ length: 30 }, (_, index) => {
    const hour = String(index).padStart(2, "0");
    return `2026-12-20T${hour}:00`;
  });
  const provider = new OpenMeteoProvider({
    fetch: async (input) => {
      const url = input instanceof URL ? input : new URL(String(input));
      assert.equal(url.searchParams.get("latitude"), "30.29365");
      assert.equal(url.searchParams.get("forecast_days"), "7");
      return jsonResponse({
        timezone: "Asia/Shanghai",
        current: {
          time: "2026-12-20T05:15",
          temperature_2m: 12.4,
          relative_humidity_2m: 68,
          apparent_temperature: 10.1,
          is_day: 0,
          weather_code: 3,
          wind_speed_10m: 9.5,
        },
        hourly: {
          time: times,
          temperature_2m: times.map((_, index) => index),
          weather_code: times.map(() => 2),
          precipitation_probability: times.map(() => 15),
        },
        daily: {
          time: ["2026-12-20", "2026-12-21"],
          weather_code: [2, 61],
          temperature_2m_max: [15, 13],
          temperature_2m_min: [6, 7],
        },
      });
    },
  });

  const report = await provider.fetchReport(location);

  assert.equal(report.location.name, "杭州");
  assert.equal(report.location.timezone, "Asia/Shanghai");
  assert.deepEqual(report.current, {
    temperature: 12.4,
    apparentTemperature: 10.1,
    humidity: 68,
    windSpeed: 9.5,
    weatherCode: 3,
    isDay: false,
    observedAt: "2026-12-20T05:15",
  });
  assert.equal(report.hourly.length, 24);
  assert.equal(report.hourly[0]?.time, "2026-12-20T05:00");
  assert.equal(report.hourly[0]?.precipitationProbability, 15);
  assert.deepEqual(report.daily[1], {
    date: "2026-12-21",
    weatherCode: 61,
    temperatureMax: 13,
    temperatureMin: 7,
  });
  assert.ok(!Number.isNaN(Date.parse(report.fetchedAt)));
});

test("reverseGeocode calls reverse geocoding API and maps city in Chinese", async () => {
  let requestedUrl = "";
  const provider = new OpenMeteoProvider({
    fetch: async (input) => {
      requestedUrl = String(input);
      return jsonResponse({
        city: "杭州市",
        locality: "拱墅区",
        principalSubdivision: "浙江省",
        countryName: "中华人民共和国",
      });
    },
  });

  const location = await provider.reverseGeocode(30.2936, 120.1614);

  const url = new URL(requestedUrl);
  assert.equal(
    url.origin + url.pathname,
    "https://api.bigdatacloud.net/data/reverse-geocode-client",
  );
  assert.equal(url.searchParams.get("latitude"), "30.2936");
  assert.equal(url.searchParams.get("longitude"), "120.1614");
  assert.equal(url.searchParams.get("localityLanguage"), "zh");
  assert.deepEqual(location, {
    id: 0,
    name: "杭州市",
    country: "中华人民共和国",
    admin1: "浙江省",
    latitude: 30.2936,
    longitude: 120.1614,
    timezone: "UTC",
  });
});

test("reverseGeocode normalizes traditional Chinese names to simplified", async () => {
  const provider = new OpenMeteoProvider({
    fetch: async () =>
      jsonResponse({
        city: "青島市",
        locality: "市南區",
        principalSubdivision: "山東省",
        countryName: "中華人民共和國",
      }),
  });

  const location = await provider.reverseGeocode(36.0671, 120.3826);

  assert.equal(location?.name, "青岛市");
  assert.equal(location?.admin1, "山东省");
  assert.equal(location?.country, "中华人民共和国");
});

test("reverseGeocode falls back to locality and returns null without a name", async () => {
  const withLocality = new OpenMeteoProvider({
    fetch: async () =>
      jsonResponse({ city: "", locality: "西湖区", principalSubdivision: "浙江省" }),
  });
  const localityLocation = await withLocality.reverseGeocode(30.25, 120.13);
  assert.equal(localityLocation?.name, "西湖区");
  assert.equal(localityLocation?.admin1, "浙江省");

  const emptyProvider = new OpenMeteoProvider({
    fetch: async () => jsonResponse({}),
  });
  assert.equal(await emptyProvider.reverseGeocode(0, 0), null);
});

test("upstream failures are wrapped in UpstreamError", async () => {
  const httpFailure = new OpenMeteoProvider({
    fetch: async () => jsonResponse({ reason: "bad gateway" }, 502),
  });
  await assert.rejects(() => httpFailure.fetchReport(location), UpstreamError);

  const networkFailure = new OpenMeteoProvider({
    fetch: async () => {
      throw new TypeError("fetch failed");
    },
  });
  await assert.rejects(() => networkFailure.searchLocations("杭州"), UpstreamError);

  const invalidPayload = new OpenMeteoProvider({
    fetch: async () => jsonResponse({ current: {} }),
  });
  await assert.rejects(() => invalidPayload.fetchReport(location), UpstreamError);
});
