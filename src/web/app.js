const form = document.querySelector("#search-form");
const input = document.querySelector("#city-input");
const submitButton = document.querySelector("#search-button");
const locateButton = document.querySelector("#locate-button");
const locateLabel = document.querySelector("#locate-label");
const quickCities = document.querySelector("#quick-cities");
const statusCard = document.querySelector("#status");
const weatherRoot = document.querySelector("#weather");
const todayText = document.querySelector("#today-text");
const clockText = document.querySelector("#clock");

const LAST_CITY_KEY = "weather:last-city";
const DEFAULT_CITY = "北京";
const AUTO_REFRESH_MS = 60_000;

const CONDITIONS = [
  { codes: [0], label: "晴", icon: "☀️", tone: "clear" },
  { codes: [1], label: "大部晴朗", icon: "🌤️", tone: "clear" },
  { codes: [2], label: "多云", icon: "⛅", tone: "cloudy" },
  { codes: [3], label: "阴", icon: "☁️", tone: "cloudy" },
  { codes: [45, 48], label: "雾", icon: "🌫️", tone: "cloudy" },
  { codes: [51, 53, 55, 56, 57], label: "毛毛雨", icon: "🌦️", tone: "rainy" },
  { codes: [61, 63, 65, 66, 67], label: "雨", icon: "🌧️", tone: "rainy" },
  { codes: [71, 73, 75, 77], label: "雪", icon: "🌨️", tone: "snowy" },
  { codes: [80, 81, 82], label: "阵雨", icon: "🌦️", tone: "rainy" },
  { codes: [85, 86], label: "阵雪", icon: "❄️", tone: "snowy" },
  { codes: [95, 96, 99], label: "雷暴", icon: "⛈️", tone: "storm" },
];

const ICONS = {
  pin: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11Z"/><circle cx="12" cy="10" r="2.5"/></svg>`,
  humidity: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5s6 6.2 6 10.5a6 6 0 0 1-12 0c0-4.3 6-10.5 6-10.5Z"/></svg>`,
  wind: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8h11a3 3 0 1 0-3-3"/><path d="M3 12h15a3 3 0 1 1-3 3"/><path d="M3 16h7"/></svg>`,
  clock: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>`,
  refresh: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.3"/><path d="M20 5v6h-6"/></svg>`,
};

let controller = null;
let locateAttempt = 0;
let currentSource = null;
let silentRefreshing = false;

function describe(code) {
  return (
    CONDITIONS.find((condition) => condition.codes.includes(code)) ?? {
      label: "未知",
      icon: "🌡️",
      tone: "clear",
    }
  );
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function setStatus(message, isError = false) {
  statusCard.textContent = message;
  statusCard.classList.toggle("error", isError);
  statusCard.classList.toggle("loading", !isError);
  statusCard.hidden = false;
}

function clearStatus() {
  statusCard.textContent = "";
  statusCard.classList.remove("error", "loading");
  statusCard.hidden = true;
}

function formatToday() {
  const now = new Date();
  todayText.textContent = now.toLocaleDateString("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "long",
  });
}

function updateClock() {
  const now = new Date();
  const dateText = now.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  const timeText = now.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  clockText.textContent = `${dateText} ${timeText}`;
  clockText.dateTime = now.toISOString();
}

function formatHour(isoTime) {
  const hour = isoTime.slice(11, 16);
  return hour || isoTime;
}

function formatDayLabel(dateText, index) {
  if (index === 0) return "今天";
  if (index === 1) return "明天";
  const date = new Date(`${dateText}T00:00:00`);
  return date.toLocaleDateString("zh-CN", { weekday: "short" });
}

function formatShortDate(dateText) {
  return dateText.slice(5).replace("-", "/");
}

function renderWeather(report) {
  const currentCondition = describe(report.current.weatherCode);
  document.body.dataset.tone = currentCondition.tone;
  const { location, current, hourly, daily } = report;
  const placeMeta =
    [location.admin1, location.country].filter(Boolean).join(" · ") ||
    formatCoordinates(location.latitude, location.longitude);
  const today = daily[0];
  const globalMin = Math.min(...daily.map((day) => day.temperatureMin));
  const globalMax = Math.max(...daily.map((day) => day.temperatureMax));
  const span = Math.max(globalMax - globalMin, 1);

  const hourlyHtml = hourly
    .map((point, index) => {
      const condition = describe(point.weatherCode);
      const rain =
        point.precipitationProbability >= 20
          ? `<div class="hour-rain">💧 ${Math.round(point.precipitationProbability)}%</div>`
          : "";
      return `
        <div class="hour${index === 0 ? " now" : ""}">
          <div class="hour-time">${index === 0 ? "现在" : formatHour(point.time)}</div>
          <div class="hour-icon" title="${escapeHtml(condition.label)}">${condition.icon}</div>
          <div class="hour-temp">${Math.round(point.temperature)}°</div>
          ${rain}
        </div>`;
    })
    .join("");

  const dailyHtml = daily
    .map((day, index) => {
      const condition = describe(day.weatherCode);
      const left = ((day.temperatureMin - globalMin) / span) * 100;
      const width = Math.max(((day.temperatureMax - day.temperatureMin) / span) * 100, 6);
      return `
        <div class="day${index === 0 ? " today" : ""}">
          <div class="day-name">
            ${formatDayLabel(day.date, index)}
            <span class="day-date">${formatShortDate(day.date)}</span>
          </div>
          <div class="day-icon" title="${escapeHtml(condition.label)}">${condition.icon}</div>
          <div class="day-min">${Math.round(day.temperatureMin)}°</div>
          <div class="range" aria-hidden="true">
            <div class="range-fill" style="left:${left}%;width:${width}%"></div>
          </div>
          <div class="day-max">${Math.round(day.temperatureMax)}°</div>
        </div>`;
    })
    .join("");

  weatherRoot.innerHTML = `
    <article class="card current-card">
      <div class="current-main">
        <h2 class="location-name">
          <span class="location-pin">${ICONS.pin}</span>
          ${escapeHtml(location.name)}
        </h2>
        <p class="location-meta muted">${escapeHtml(placeMeta)}</p>
        <div class="temperature-row">
          <div class="temperature-icon" aria-hidden="true">${currentCondition.icon}</div>
          <div class="temperature">${Math.round(current.temperature)}°</div>
        </div>
        <p class="condition-label">
          <span class="condition-main">${escapeHtml(currentCondition.label)}</span>
          <span class="muted">
            体感 ${Math.round(current.apparentTemperature)}°
            ${today ? `· 今日 ${Math.round(today.temperatureMin)}° / ${Math.round(today.temperatureMax)}°` : ""}
          </span>
        </p>
      </div>
      <div class="metrics">
        <div class="metric">
          <span class="metric-label">${ICONS.humidity} 相对湿度</span>
          <span class="metric-value">${Math.round(current.humidity)}%</span>
        </div>
        <div class="metric">
          <span class="metric-label">${ICONS.wind} 风速</span>
          <span class="metric-value">${Math.round(current.windSpeed)} km/h</span>
        </div>
        <div class="metric">
          <span class="metric-label">${ICONS.clock} 观测时间</span>
          <span class="metric-value">${escapeHtml(formatHour(current.observedAt))}</span>
        </div>
        <div class="metric">
          <span class="metric-label">${ICONS.refresh} 更新时间</span>
          <span class="metric-value">${escapeHtml(
            new Date(report.fetchedAt).toLocaleTimeString("zh-CN", {
              hour: "2-digit",
              minute: "2-digit",
            }),
          )}</span>
        </div>
      </div>
    </article>
    <section class="card section-card" aria-label="未来 24 小时">
      <h3 class="section-title">未来 24 小时 <span>逐小时预报</span></h3>
      <div class="hourly">${hourlyHtml || '<span class="muted">暂无逐小时数据</span>'}</div>
    </section>
    <section class="card section-card" aria-label="未来 7 天">
      <h3 class="section-title">未来 7 天 <span>每日高低温</span></h3>
      <div class="daily">${dailyHtml || '<span class="muted">暂无每日预报</span>'}</div>
    </section>`;
  weatherRoot.hidden = false;
}

function formatCoordinates(latitude, longitude) {
  const lat = `${Math.abs(latitude).toFixed(2)}°${latitude >= 0 ? "N" : "S"}`;
  const lon = `${Math.abs(longitude).toFixed(2)}°${longitude >= 0 ? "E" : "W"}`;
  return `${lat} · ${lon}`;
}

function setBusy(busy) {
  submitButton.disabled = busy;
  locateButton.disabled = busy;
}

async function requestWeather(url, { statusMessage, onSuccess }) {
  locateAttempt += 1;
  locateLabel.textContent = "定位";
  controller?.abort();
  const requestController = new AbortController();
  controller = requestController;
  setBusy(true);
  setStatus(statusMessage);
  weatherRoot.hidden = true;

  try {
    const response = await fetch(url, {
      signal: requestController.signal,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(payload?.error?.message ?? `查询失败（HTTP ${response.status}）`);
    }
    clearStatus();
    renderWeather(payload);
    onSuccess?.(payload);
  } catch (error) {
    if (error?.name === "AbortError") {
      if (currentSource?.url === url) currentSource = null;
      return;
    }
    if (currentSource?.url === url) currentSource = null;
    document.body.dataset.tone = "cloudy";
    setStatus(error?.message || "网络异常，请稍后重试", true);
  } finally {
    if (controller === requestController) {
      setBusy(false);
    }
  }
}

async function refreshCurrentWeather() {
  if (!currentSource || silentRefreshing || document.hidden) return;
  if (controller) {
    controller.abort();
    controller = null;
    setBusy(false);
  }
  silentRefreshing = true;
  const source = currentSource;
  const requestController = new AbortController();
  try {
    const response = await fetch(source.url, { signal: requestController.signal });
    if (!response.ok) return;
    const payload = await response.json().catch(() => null);
    if (!payload || !currentSource || currentSource !== source) return;
    renderWeather(payload);
  } catch {
    // 静默刷新失败时保留当前展示，等待下一次刷新重试
  } finally {
    silentRefreshing = false;
  }
}

async function loadWeather(rawCity) {
  const city = rawCity.trim();
  if (!city) {
    setStatus("请输入城市名称", true);
    input.focus();
    return;
  }

  currentSource = { url: `/api/weather?city=${encodeURIComponent(city)}` };
  await requestWeather(`/api/weather?city=${encodeURIComponent(city)}`, {
    statusMessage: "正在查询天气…",
    onSuccess: (payload) => {
      input.value = payload.location.name;
      localStorage.setItem(LAST_CITY_KEY, city);
    },
  });
}

async function loadWeatherByCoordinates(latitude, longitude) {
  const params = new URLSearchParams({
    lat: latitude.toFixed(4),
    lon: longitude.toFixed(4),
  });
  currentSource = { url: `/api/weather?${params}` };
  await requestWeather(`/api/weather?${params}`, {
    statusMessage: "正在获取当前位置天气…",
    onSuccess: (payload) => {
      input.value = payload.location.name;
    },
  });
}

function geolocationErrorMessage(error) {
  if (error?.code === 1) {
    return "定位权限被拒绝，请在浏览器设置中允许定位，或直接搜索城市";
  }
  if (error?.code === 2) {
    return "暂时无法获取当前位置，请稍后重试或直接搜索城市";
  }
  if (error?.code === 3) {
    return "定位超时，请重试或直接搜索城市";
  }
  return "定位失败，请稍后重试或直接搜索城市";
}

function locateCurrentPosition({ fallbackCity = null } = {}) {
  if (!("geolocation" in navigator)) {
    if (fallbackCity) {
      loadWeather(fallbackCity);
      return;
    }
    setStatus("当前浏览器不支持定位，请直接搜索城市", true);
    return;
  }
  if (!window.isSecureContext) {
    if (fallbackCity) {
      loadWeather(fallbackCity);
      return;
    }
    setStatus("定位功能需要在 HTTPS 或 localhost 下使用", true);
    return;
  }

  setBusy(true);
  locateLabel.textContent = "定位中…";
  setStatus("正在获取当前位置…");
  const attempt = ++locateAttempt;
  navigator.geolocation.getCurrentPosition(
    (position) => {
      if (attempt !== locateAttempt) return;
      locateLabel.textContent = "定位";
      loadWeatherByCoordinates(position.coords.latitude, position.coords.longitude);
    },
    (error) => {
      if (attempt !== locateAttempt) return;
      locateLabel.textContent = "定位";
      if (fallbackCity) {
        loadWeather(fallbackCity);
        return;
      }
      setBusy(false);
      document.body.dataset.tone = "cloudy";
      setStatus(geolocationErrorMessage(error), true);
    },
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
  );
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  loadWeather(input.value);
});

quickCities.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-city]");
  if (!button) return;
  input.value = button.dataset.city;
  loadWeather(button.dataset.city);
});

locateButton.addEventListener("click", locateCurrentPosition);

function connectLiveReload() {
  if (typeof EventSource === "undefined") return;
  const events = new EventSource("/api/events");
  let bootId = null;
  events.addEventListener("hello", (event) => {
    if (bootId !== null && bootId !== event.data) {
      window.location.reload();
      return;
    }
    bootId = event.data;
  });
  events.addEventListener("reload", () => window.location.reload());
}

formatToday();
updateClock();
setInterval(updateClock, 1000);
setInterval(refreshCurrentWeather, AUTO_REFRESH_MS);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshCurrentWeather();
});
connectLiveReload();
const fallbackCity = localStorage.getItem(LAST_CITY_KEY) || DEFAULT_CITY;
input.value = fallbackCity;
if ("geolocation" in navigator && window.isSecureContext) {
  locateCurrentPosition({ fallbackCity });
} else {
  loadWeather(fallbackCity);
}
