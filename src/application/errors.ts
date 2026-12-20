export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export class LocationNotFoundError extends Error {
  constructor(query: string) {
    super(`未找到城市：${query}`);
    this.name = "LocationNotFoundError";
  }
}

export class UpstreamError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "UpstreamError";
  }
}
