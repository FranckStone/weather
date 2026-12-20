# Weather

一个分层架构的轻量天气 Web 应用：输入城市名，查看当前天气、未来 24 小时和未来 7 天预报。天气与地理编码数据来自免费的 [Open-Meteo](https://open-meteo.com/)，无需 API Key。

## 快速开始

需要 Node.js 24 或更高版本（直接运行 TypeScript，无需构建）。

```bash
cd weather
npm start
```

打开 <http://127.0.0.1:3000>。

其他命令：

```bash
npm run dev        # 监听文件变化自动重启，页面也会自动刷新
npm test           # 运行 node:test 单元测试，无需安装依赖
npm run typecheck  # TypeScript 严格类型检查（需要先 npm install）
```

`npm start`、`npm test` 零运行时依赖；`npm install` 只用于安装 TypeScript 和 Node 类型定义以做类型检查。

## 配置

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 监听端口 |
| `HOST` | `127.0.0.1` | 监听地址，部署到容器时可设为 `0.0.0.0` |
| `CACHE_TTL_MS` | `600000` | 天气预报缓存时间（毫秒） |
| `UPSTREAM_TIMEOUT_MS` | `8000` | 上游请求超时（毫秒） |

## HTTP 接口

### `GET /api/weather?city=杭州`

返回城市当前天气、未来 24 小时与 7 天预报。

也可以用经纬度查询当前定位天气：`GET /api/weather?lat=30.2936&lon=120.1614`。坐标会先通过 BigDataCloud 逆地理编码解析为城市名；解析失败时以“当前位置”和经纬度展示。

```bash
curl 'http://127.0.0.1:3000/api/weather?city=%E6%9D%AD%E5%B7%9E'
```

成功响应（节选）：

```json
{
  "location": {
    "id": 1808926,
    "name": "杭州",
    "country": "中国",
    "admin1": "浙江",
    "latitude": 30.29365,
    "longitude": 120.16142,
    "timezone": "Asia/Shanghai"
  },
  "current": {
    "temperature": -1.6,
    "apparentTemperature": -5.5,
    "humidity": 76,
    "windSpeed": 7.4,
    "weatherCode": 0,
    "isDay": false,
    "observedAt": "2026-12-20T22:00"
  },
  "hourly": [],
  "daily": [],
  "fetchedAt": "2026-12-20T14:03:34.000Z"
}
```

错误响应统一为 `{ "error": { "code": "...", "message": "..." } }`：

| HTTP 状态 | code | 场景 |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | 城市名为空或过长；经纬度缺失、格式错误或超出范围 |
| `404` | `LOCATION_NOT_FOUND` | 未找到匹配城市 |
| `405` | `METHOD_NOT_ALLOWED` | 不支持的 HTTP 方法 |
| `502` | `UPSTREAM_ERROR` | 上游超时、网络失败、返回错误或数据不完整 |
| `500` | `INTERNAL_ERROR` | 未预期异常 |

### `GET /api/health`

返回 `{ "status": "ok" }`。

### `GET /api/events`

Server-Sent Events 流，供 `npm run dev` 时的页面自动刷新使用：连接后先发送 `hello` 事件（携带本次启动的 `bootId`），`src/web/` 变更后发送 `reload` 事件，服务重启后 `bootId` 变化也会触发刷新。

## 目录结构

```text
weather/
├── src/
│   ├── domain/           # 纯领域模型与天气码映射，无 IO
│   ├── application/      # 用例编排、端口接口、领域错误
│   ├── infrastructure/   # Open-Meteo 适配器、内存缓存
│   ├── interfaces/       # HTTP 服务与路由
│   ├── web/              # 原生 HTML/CSS/ESM 前端
│   ├── config.ts         # 环境变量配置
│   └── main.ts           # 组合根
├── tests/                # node:test 单元测试
├── ARCHITECTURE.md       # 架构说明与演进讨论
└── package.json
```

更完整的分层理由、关键取舍和演进路线见 [ARCHITECTURE.md](./ARCHITECTURE.md)。
