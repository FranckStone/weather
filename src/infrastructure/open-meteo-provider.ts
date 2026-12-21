import { UpstreamError } from "../application/errors.ts";
import type { WeatherProvider } from "../application/ports.ts";
import type {
  CurrentWeather,
  DailyPoint,
  HourlyPoint,
  Location,
  WeatherReport,
} from "../domain/weather.ts";
import { toSimplified } from "../domain/traditional-chinese.ts";

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface OpenMeteoProviderOptions {
  fetch?: FetchLike;
  timeoutMs?: number;
  geocodingBaseUrl?: string;
  reverseGeocodingBaseUrl?: string;
  forecastBaseUrl?: string;
  language?: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => asString(item)) : [];
}

function asNumberArray(value: unknown): number[] {
  return Array.isArray(value) ? value.map((item) => asNumber(item)) : [];
}

export class OpenMeteoProvider implements WeatherProvider {
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly geocodingBaseUrl: string;
  private readonly reverseGeocodingBaseUrl: string;
  private readonly forecastBaseUrl: string;
  private readonly language: string;

  constructor(options: OpenMeteoProviderOptions = {}) {
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = options.timeoutMs ?? 8000;
    this.geocodingBaseUrl =
      options.geocodingBaseUrl ?? "https://geocoding-api.open-meteo.com/v1/search";
    this.reverseGeocodingBaseUrl =
      options.reverseGeocodingBaseUrl ??
      "https://api.bigdatacloud.net/data/reverse-geocode-client";
    this.forecastBaseUrl =
      options.forecastBaseUrl ?? "https://api.open-meteo.com/v1/forecast";
    this.language = options.language ?? "zh";
  }

  async searchLocations(query: string): Promise<Location[]> {
    const url = new URL(this.geocodingBaseUrl);
    url.searchParams.set("name", query);
    url.searchParams.set("count", "5");
    url.searchParams.set("language", this.language);
    url.searchParams.set("format", "json");

    const payload = await this.requestJson(url);
    const results = Array.isArray(payload.results) ? payload.results : [];

    return results.flatMap((item) => {
      const record = asRecord(item);
      if (!record) return [];
      const name = asString(record.name);
      const latitude = asNumber(record.latitude, Number.NaN);
      const longitude = asNumber(record.longitude, Number.NaN);
      if (!name || Number.isNaN(latitude) || Number.isNaN(longitude)) return [];
      const admin2 = asString(record.admin2);
      return [
        {
          id: asNumber(record.id),
          name,
          country: asString(record.country),
          admin1: asString(record.admin1) || undefined,
          ...(admin2 ? { admin2 } : {}),
          latitude,
          longitude,
          timezone: asString(record.timezone, "UTC"),
          population: asNumber(record.population, Number.NaN) || undefined,
        } satisfies Location,
      ];
    });
  }

  async reverseGeocode(latitude: number, longitude: number): Promise<Location | null> {
    const url = new URL(this.reverseGeocodingBaseUrl);
    url.searchParams.set("latitude", String(latitude));
    url.searchParams.set("longitude", String(longitude));
    url.searchParams.set("localityLanguage", this.language);

    const payload = await this.requestJson(url);
    const name =
      asString(payload.city) ||
      asString(payload.locality) ||
      asString(payload.principalSubdivision);
    if (!name) return null;

    return {
      id: 0,
      name: toSimplified(name),
      country: toSimplified(asString(payload.countryName)),
      admin1: toSimplified(asString(payload.principalSubdivision)) || undefined,
      latitude,
      longitude,
      timezone: "UTC",
    };
  }

  async fetchReport(location: Location): Promise<WeatherReport> {
    const url = new URL(this.forecastBaseUrl);
    url.searchParams.set("latitude", String(location.latitude));
    url.searchParams.set("longitude", String(location.longitude));
    url.searchParams.set(
      "current",
      [
        "temperature_2m",
        "relative_humidity_2m",
        "apparent_temperature",
        "is_day",
        "weather_code",
        "wind_speed_10m",
      ].join(","),
    );
    url.searchParams.set("hourly", "temperature_2m,weather_code,precipitation_probability");
    url.searchParams.set("daily", "weather_code,temperature_2m_max,temperature_2m_min");
    url.searchParams.set("timezone", "auto");
    url.searchParams.set("forecast_days", "7");

    const payload = await this.requestJson(url);
    const currentRecord = asRecord(payload.current);
    const hourlyRecord = asRecord(payload.hourly);
    const dailyRecord = asRecord(payload.daily);
    if (!currentRecord || !hourlyRecord || !dailyRecord) {
      throw new UpstreamError("天气服务返回的数据不完整");
    }

    const current: CurrentWeather = {
      temperature: asNumber(currentRecord.temperature_2m),
      apparentTemperature: asNumber(currentRecord.apparent_temperature),
      humidity: asNumber(currentRecord.relative_humidity_2m),
      windSpeed: asNumber(currentRecord.wind_speed_10m),
      weatherCode: asNumber(currentRecord.weather_code),
      isDay: asNumber(currentRecord.is_day) === 1,
      observedAt: asString(currentRecord.time),
    };

    const hourly = this.mapHourly(hourlyRecord, current.observedAt);
    const daily = this.mapDaily(dailyRecord);

    return {
      location: {
        ...location,
        timezone: asString(payload.timezone, location.timezone),
      },
      current,
      hourly,
      daily,
      fetchedAt: new Date().toISOString(),
    };
  }

  private mapHourly(record: Record<string, unknown>, observedAt: string): HourlyPoint[] {
    const times = asStringArray(record.time);
    const temperatures = asNumberArray(record.temperature_2m);
    const weatherCodes = asNumberArray(record.weather_code);
    const precipitation = asNumberArray(record.precipitation_probability);
    const currentHour = observedAt.slice(0, 13);
    let startIndex = times.findIndex((time) => time.slice(0, 13) >= currentHour);
    if (startIndex < 0) startIndex = 0;

    const points: HourlyPoint[] = [];
    for (let index = startIndex; index < times.length && points.length < 24; index += 1) {
      const time = times[index];
      if (!time) continue;
      points.push({
        time,
        temperature: temperatures[index] ?? 0,
        weatherCode: weatherCodes[index] ?? 0,
        precipitationProbability: precipitation[index] ?? 0,
      });
    }
    return points;
  }

  private mapDaily(record: Record<string, unknown>): DailyPoint[] {
    const dates = asStringArray(record.time);
    const weatherCodes = asNumberArray(record.weather_code);
    const maxTemperatures = asNumberArray(record.temperature_2m_max);
    const minTemperatures = asNumberArray(record.temperature_2m_min);

    return dates.map((date, index) => ({
      date,
      weatherCode: weatherCodes[index] ?? 0,
      temperatureMax: maxTemperatures[index] ?? 0,
      temperatureMin: minTemperatures[index] ?? 0,
    }));
  }

  private async requestJson(url: URL): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new UpstreamError("天气服务暂时不可用", { cause: error });
    }

    if (!response.ok) {
      throw new UpstreamError(`天气服务返回错误（HTTP ${response.status}）`);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      throw new UpstreamError("天气服务返回了无法解析的数据", { cause: error });
    }

    const record = asRecord(payload);
    if (!record) {
      throw new UpstreamError("天气服务返回了无法解析的数据");
    }
    return record;
  }
}
