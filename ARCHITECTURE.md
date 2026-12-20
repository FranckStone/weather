# 天气项目架构说明

## 1. 目标与边界

当前版本聚焦一个明确用例：**用户按城市名查询当前天气、未来 24 小时和未来 7 天预报**。

刻意不做的事情（留给后续演进）：

- 用户账号、收藏城市同步；
- 天气推送、预警订阅；
- 历史天气与气候统计；
- 多城市对比、地图图层。

这些能力多数可以沿现有边界扩展，不需要推翻核心结构。

## 2. 总体结构

采用 **端口与适配器（Hexagonal / Clean Architecture 的轻量实践）**，依赖方向从外向内：

```text
                          ┌───────────────────────────────┐
  浏览器                  │  interfaces/http-server.ts    │
  index.html/app.js ─────▶│  /api/weather  /api/health    │
                          │  静态资源                     │
                          └──────────────┬────────────────┘
                                         │ 调用用例
                                         ▼
                          ┌───────────────────────────────┐
                          │  application/                 │
                          │  WeatherService               │
                          │  ports.ts（WeatherProvider、   │
                          │  Cache、Clock）               │
                          └───────┬───────────────┬───────┘
                                  │ 依赖接口       │ 依赖接口
                        ┌─────────▼─────┐  ┌──────▼──────────┐
                        │ infrastructure│  │ infrastructure  │
                        │ OpenMeteo     │  │ MemoryCache     │
                        │ Provider      │  │                 │
                        └─────────┬─────┘  └─────────────────┘
                                  │ HTTPS
                                  ▼
                        geocoding-api.open-meteo.com
                        api.open-meteo.com

  domain/weather.ts 被以上所有层引用，自身不依赖任何外部模块。
  main.ts 是组合根：唯一负责把具体实现装配起来的地方。
```

### 各层职责

| 层 | 位置 | 职责 | 不做什么 |
| --- | --- | --- | --- |
| 领域层 | `src/domain/weather.ts` | 定义 `Location`、`CurrentWeather`、`HourlyPoint`、`DailyPoint`、`WeatherReport` 等类型；WMO 天气码到中文描述/图标的映射 | 不发请求、不读写缓存、不关心 HTTP |
| 应用层 | `src/application/` | 校验输入、编排“地理编码 → 查缓存 → 取预报 → 写缓存”；定义 `WeatherProvider`、`Cache`、`Clock` 端口和 `ValidationError`、`LocationNotFoundError`、`UpstreamError` | 不知道 Open-Meteo 的 URL 长什么样，不知道 HTTP 状态码 |
| 基础设施层 | `src/infrastructure/` | `OpenMeteoProvider` 调用上游并映射成领域模型、处理超时与错误；`MemoryCache` 提供带 TTL 和 LRU 淘汰的缓存 | 不做业务校验、不直接响应 HTTP |
| 接口层 | `src/interfaces/http-server.ts` | 解析路由和查询参数、把领域错误映射为 HTTP 状态码、输出 JSON、托管静态文件并防目录穿越 | 不直接调用上游或缓存 |
| 前端 | `src/web/` | 城市搜索、快捷城市、24 小时横向滚动、7 天温度区间条、加载/错误状态、记住上次查询城市 | 不直连 Open-Meteo |
| 组合根 | `src/main.ts` | 读取配置、实例化适配器、注入 `WeatherService`、启动服务并处理退出信号 | 不包含业务逻辑 |

## 3. 一次请求的流程

```text
GET /api/weather?city=杭州
  → http-server 解析 city，调用 WeatherService.getWeatherByCity
  → 校验城市名非空且不过长（否则 ValidationError → 400）
  → 调用 provider.searchLocations("杭州")
      → OpenMeteoProvider 请求地理编码接口并解析出 Location[]
  → 没有结果（LocationNotFoundError → 404）
  → 用经纬度生成缓存键 weather:30.294,120.161
      → 命中缓存：直接返回
      → 未命中：provider.fetchReport(location) 请求预报接口
        → 映射 current / hourly（截取未来 24 小时）/ daily（7 天）
        → 写入缓存（TTL 默认 10 分钟）
  → 接口层返回 200 + JSON
  → 前端渲染
```

缓存键使用坐标而不是城市名，避免“杭州”“杭州市”重复请求同一天气数据；地理编码仍按城市名查询，因此目前每次请求都会访问一次地理编码接口。

## 4. 关键决策与取舍

### 4.1 为什么由后端代理上游，而不是浏览器直连？

- 后续如果换成需要 API Key 的供应商，密钥不会暴露到前端；
- 可以在服务端统一缓存、超时控制、错误归一化；
- 前端只依赖自己的 `/api/weather` 契约，换供应商不影响页面；
- 代价是多一个需要部署的 Node 服务。

对纯本地玩具项目，浏览器直连会更省事；当前结构为后续上线留了余地。

### 4.2 为什么用端口接口 + 适配器？

`WeatherService` 只依赖 `WeatherProvider` 和 `Cache` 接口，因此：

- 测试里可以注入假 provider、假时钟，不访问外网；
- 迁移到和风天气、WeatherAPI 等只需新增一个适配器；
- 把内存缓存换成 Redis/SQLite 只需实现 `Cache` 接口。

### 4.3 为什么选择零运行时依赖 + 原生前端？

- Node 24 原生剥离 TypeScript 类型，`node src/main.ts` 可直接运行；
- 浏览器端用原生 HTML/CSS/ESM，无需打包器，启动成本和认知负担低；
- 当前页面规模小，框架带来的收益有限。

代价与应对：

- 没有 HMR 和组件化，页面继续变大时再引入 Vite/React 或类似方案；
- 天气码映射在 `domain/weather.ts` 和 `web/app.js` 各有一份。若映射继续变复杂，建议让 API 返回已计算好的 `condition` 字段，或引入构建步骤共享模块；
- 前端用原生 DOM 字符串模板渲染，所有用户可控文本（城市名等）都经过 `escapeHtml`。

### 4.4 缓存策略

- 内存 `Map` + TTL + LRU 上限（默认 500 条）；
- 预报缓存 TTL 默认 10 分钟，通过 `CACHE_TTL_MS` 可调；
- 只缓存预报结果，不缓存地理编码；命中只省掉预报请求；
- 单进程内存缓存在多实例部署时不共享，届时替换为 Redis 即可，不影响应用层。

### 4.5 错误处理

应用层抛领域错误，接口层统一映射：

| 领域错误 | HTTP | 含义 |
| --- | --- | --- |
| `ValidationError` | 400 | 输入不合法 |
| `LocationNotFoundError` | 404 | 城市不存在 |
| `UpstreamError` | 502 | 上游网络、HTTP、解析或数据不完整 |
| 其他异常 | 500 | 记录日志并返回通用提示，不泄露堆栈 |

上游请求使用 `AbortSignal.timeout` 防止慢请求拖垮服务；前端用 `AbortController` 取消过期的查询，避免快速连续搜索时旧响应覆盖新结果。

### 4.6 安全考虑

- 静态文件解析后用 `path.resolve` 校验必须位于 `webRoot` 内，防止目录穿越；
- 默认只监听 `127.0.0.1`，需要对外提供时显式设置 `HOST=0.0.0.0`；
- 前端渲染动态文本时转义 HTML；
- 当前没有鉴权、限流和 CSP，公网部署前应在反向代理或应用层补上。

## 5. 测试策略

- `tests/weather-service.test.ts`：输入校验、找不到城市、坐标缓存命中、缓存过期与 LRU 淘汰；
- `tests/open-meteo-provider.test.ts`：用假 `fetch` 校验请求参数、字段映射、24 小时截取、HTTP/网络/畸形响应包装为 `UpstreamError`；
- `tests/http-server.test.ts`：用假 service 启动真实 HTTP 服务，校验正常响应、400/404/502/500/405 映射、静态资源与未知路径；
- 所有自动化测试不依赖外网。真实 Open-Meteo 连通性通过启动服务后 `curl` 手工冒烟验证。

未覆盖：真实浏览器交互的端到端自动化测试、并发请求压力测试。

## 6. 后续演进路线

### 近期（低成本、收益直接）

1. 地理编码结果缓存，减少每次查询的上游请求；
2. 城市消歧：同名城市（如多个 Springfield）允许用户从候选列表中选择，而不是永远取第一条；
3. 前端拆出条件渲染与状态管理模块，增加键盘可访问性和骨架屏；
4. 让 API 返回 `condition: { label, icon }`，消除前后端映射重复。

> 经纬度查询与浏览器定位已实现（`/api/weather?lat=&lon=`，逆地理编码由 BigDataCloud 提供，失败时回退为“当前位置”）。

### 中期（产品变复杂后）

1. 收藏城市 + 本地存储，或引入轻量数据库做账号同步；
2. 多供应商适配器与失败降级（主供应商失败时切换备用）；
3. 用 Redis 替代内存缓存，支持多实例部署与主动预热；
4. 增加请求日志、上游耗时、缓存命中率的可观测指标；
5. 若前端交互显著增长，引入 Vite + 组件框架并保留现有 API 契约。

### 生产化上线前

1. 反向代理终止 TLS，配置 CSP、安全响应头；
2. 按 IP 限流，防止被当作免费代理刷上游额度；
3. 容器化与健康检查（可基于 `/api/health` 扩展上游状态检查）；
4. 契约测试与 CI（`npm test && npm run typecheck`）。

## 7. 架构自检问题

后续改动时可以用这几个问题检验边界是否仍然清晰：

- 新增一个天气供应商，是否需要修改 `application/` 或 `interfaces/`？理想情况下不需要。
- 领域模型里是否出现了 `fetch`、`Request`、`Response`、SQL 或文件系统？
- `WeatherService` 是否知道 HTTP 状态码或 Open-Meteo 的字段名？
- 前端是否依赖了上游接口的数据结构？它只应依赖 `/api/weather` 的返回契约。
- 新的缓存实现是否只需实现 `Cache` 接口就能接入？
