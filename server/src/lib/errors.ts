export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'SETUP_REQUIRED'
  | 'INSUFFICIENT_STOCK'
  | 'DISCOUNT_NOT_ALLOWED'
  | 'CONFIRMATION_REQUIRED'
  | 'PRICE_CHANGED'
  | 'PROVIDER_NOT_CONFIGURED'
  | 'PROVIDER_ERROR'
  | 'RATE_LIMITED'
  | 'PAYLOAD_TOO_LARGE'
  | 'INTERNAL_ERROR';

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  SETUP_REQUIRED: 409,
  INSUFFICIENT_STOCK: 409,
  DISCOUNT_NOT_ALLOWED: 422,
  CONFIRMATION_REQUIRED: 422,
  PRICE_CHANGED: 409,
  PROVIDER_NOT_CONFIGURED: 503,
  PROVIDER_ERROR: 502,
  RATE_LIMITED: 429,
  PAYLOAD_TOO_LARGE: 413,
  INTERNAL_ERROR: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = STATUS[code];
    this.details = details;
  }
}
