import type { Location, WeatherReport } from "../domain/weather.ts";
import { LocationNotFoundError, UpstreamError, ValidationError } from "./errors.ts";
import type { Cache, Clock, WeatherProvider } from "./ports.ts";

const MAX_CITY_LENGTH = 80;
const CURRENT_LOCATION_NAME = "当前位置";

function parseCoordinate(
  raw: string | number,
  min: number,
  max: number,
  label: string,
): number {
  const text = typeof raw === "string" ? raw.trim() : String(raw);
  if (!text) {
    throw new ValidationError(`缺少${label}`);
  }
  const value = Number(text);
  if (!Number.isFinite(value)) {
    throw new ValidationError(`${label}格式不正确`);
  }
  if (value < min || value > max) {
    throw new ValidationError(`${label}超出范围`);
  }
  return value;
}

export interface WeatherServiceDeps {
  provider: WeatherProvider;
  cache: Cache;
  clock?: Clock;
  cacheTtlMs: number;
}

export class WeatherService {
  private readonly provider: WeatherProvider;
  private readonly cache: Cache;
  private readonly clock: Clock;
  private readonly cacheTtlMs: number;

  constructor(deps: WeatherServiceDeps) {
    this.provider = deps.provider;
    this.cache = deps.cache;
    this.clock = deps.clock ?? { now: () => new Date() };
    this.cacheTtlMs = deps.cacheTtlMs;
  }

  async getWeatherByCity(rawCity: string): Promise<WeatherReport> {
    const city = rawCity.trim();
    if (!city) {
      throw new ValidationError("请输入城市名称");
    }
    if (city.length > MAX_CITY_LENGTH) {
      throw new ValidationError("城市名称过长");
    }

    const locations = await this.provider.searchLocations(city);
    const location = locations[0];
    if (!location) {
      throw new LocationNotFoundError(city);
    }

    return this.getReport(location);
  }

  async getWeatherByCoordinates(
    rawLatitude: string | number,
    rawLongitude: string | number,
  ): Promise<WeatherReport> {
    const latitude = parseCoordinate(rawLatitude, -90, 90, "纬度");
    const longitude = parseCoordinate(rawLongitude, -180, 180, "经度");

    const coordsKey = `weather:coords:${latitude.toFixed(3)},${longitude.toFixed(3)}`;
    const cached = this.cache.get<WeatherReport>(coordsKey);
    if (cached) {
      return cached;
    }

    let location: Location = {
      id: 0,
      name: CURRENT_LOCATION_NAME,
      country: "",
      latitude,
      longitude,
      timezone: "UTC",
    };
    try {
      const resolved = await this.provider.reverseGeocode(latitude, longitude);
      if (resolved) {
        location = { ...resolved, latitude, longitude };
      }
    } catch (error) {
      if (!(error instanceof UpstreamError)) {
        throw error;
      }
    }

    return this.getReport(location, "weather:coords");
  }

  private async getReport(
    location: WeatherReport["location"],
    cachePrefix = "weather",
  ): Promise<WeatherReport> {
    const cacheKey = `${cachePrefix}:${location.latitude.toFixed(3)},${location.longitude.toFixed(3)}`;
    const cached = this.cache.get<WeatherReport>(cacheKey);
    if (cached) {
      return cached;
    }

    const report = await this.provider.fetchReport(location);
    this.cache.set(cacheKey, report, this.cacheTtlMs);
    return report;
  }
}
