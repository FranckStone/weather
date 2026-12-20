import type { Location, WeatherReport } from "../domain/weather.ts";

export interface WeatherProvider {
  searchLocations(query: string): Promise<Location[]>;
  reverseGeocode(latitude: number, longitude: number): Promise<Location | null>;
  fetchReport(location: Location): Promise<WeatherReport>;
}

export interface Cache {
  get<T>(key: string): T | undefined;
  set<T>(key: string, value: T, ttlMs: number): void;
}

export interface Clock {
  now(): Date;
}
