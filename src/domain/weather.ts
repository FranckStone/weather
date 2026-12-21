export interface Location {
  id: number;
  name: string;
  country: string;
  admin1?: string;
  admin2?: string;
  latitude: number;
  longitude: number;
  timezone: string;
  population?: number;
}

export interface CurrentWeather {
  temperature: number;
  apparentTemperature: number;
  humidity: number;
  windSpeed: number;
  weatherCode: number;
  isDay: boolean;
  observedAt: string;
}

export interface HourlyPoint {
  time: string;
  temperature: number;
  weatherCode: number;
  precipitationProbability: number;
}

export interface DailyPoint {
  date: string;
  weatherCode: number;
  temperatureMax: number;
  temperatureMin: number;
}

export interface WeatherReport {
  location: Location;
  current: CurrentWeather;
  hourly: HourlyPoint[];
  daily: DailyPoint[];
  fetchedAt: string;
}

export interface WeatherCondition {
  label: string;
  icon: string;
}

const CONDITIONS: ReadonlyArray<{ codes: ReadonlyArray<number>; label: string; icon: string }> = [
  { codes: [0], label: "晴", icon: "☀️" },
  { codes: [1], label: "大部晴朗", icon: "🌤️" },
  { codes: [2], label: "多云", icon: "⛅" },
  { codes: [3], label: "阴", icon: "☁️" },
  { codes: [45, 48], label: "雾", icon: "🌫️" },
  { codes: [51, 53, 55, 56, 57], label: "毛毛雨", icon: "🌦️" },
  { codes: [61, 63, 65, 66, 67], label: "雨", icon: "🌧️" },
  { codes: [71, 73, 75, 77], label: "雪", icon: "🌨️" },
  { codes: [80, 81, 82], label: "阵雨", icon: "🌦️" },
  { codes: [85, 86], label: "阵雪", icon: "❄️" },
  { codes: [95, 96, 99], label: "雷暴", icon: "⛈️" },
];

/** WMO weather interpretation code -> display label and icon. */
export function describeWeatherCode(code: number): WeatherCondition {
  for (const condition of CONDITIONS) {
    if (condition.codes.includes(code)) {
      return { label: condition.label, icon: condition.icon };
    }
  }
  return { label: "未知", icon: "🌡️" };
}
