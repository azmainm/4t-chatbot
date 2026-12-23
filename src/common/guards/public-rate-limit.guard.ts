import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'crypto';
import { isIP } from 'net';
import type { Request } from 'express';
import { SERVICE_KEY_HEADER } from './service-key.guard';

/** Questions one address may ask the open website bot per window when no limit is configured. */
const DEFAULT_PUBLIC_RATE_LIMIT = 30;
const WINDOW_MS = 60_000;
/** Above this many tracked addresses, finished windows are swept. */
const SWEEP_THRESHOLD = 5_000;

/**
 * Caps how often one address can call the open website bot, so the OpenAI key
 * cannot be spent without limit. Callers with a valid service key (the CRM
 * backend, which applies its own per-person limits) are not counted. The
 * address is Cloudflare's `CF-Connecting-IP` (Render routes through
 * Cloudflare), else the socket address. Counted per instance, in memory.
 */
@Injectable()
export class PublicRateLimitGuard implements CanActivate {
  private readonly limit: number;
  private readonly serviceKey: string;
  private readonly windows = new Map<
    string,
    { startedAt: number; count: number }
  >();

  constructor(config: ConfigService) {
    const configured = Number(config.get<string>('CHATBOT_PUBLIC_RATE_LIMIT'));
    this.limit =
      Number.isInteger(configured) && configured > 0
        ? configured
        : DEFAULT_PUBLIC_RATE_LIMIT;
    this.serviceKey = config.get<string>('CHATBOT_SERVICE_KEY') ?? '';
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (this.hasServiceKey(request)) return true;

    const now = Date.now();
    if (this.windows.size > SWEEP_THRESHOLD) this.sweep(now);
    const address = clientAddress(request);
    const window = this.windows.get(address);
    if (!window || now - window.startedAt >= WINDOW_MS) {
      this.windows.set(address, { startedAt: now, count: 1 });
      return true;
    }
    window.count += 1;
    if (window.count > this.limit) {
      throw new HttpException(
        'Too many questions. Please wait a minute and try again.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }

  private hasServiceKey(request: Request): boolean {
    const sent = request.headers[SERVICE_KEY_HEADER];
    return (
      typeof sent === 'string' &&
      !!this.serviceKey &&
      keysMatch(sent, this.serviceKey)
    );
  }

  private sweep(now: number): void {
    for (const [address, window] of this.windows) {
      if (now - window.startedAt >= WINDOW_MS) this.windows.delete(address);
    }
  }
}

/** Constant-time comparison that also hides the expected key's length. */
export function keysMatch(sent: string, expected: string): boolean {
  const a = Buffer.from(sent);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function clientAddress(request: Request): string {
  const header = request.headers['cf-connecting-ip'];
  const value = (Array.isArray(header) ? header[0] : header)?.trim();
  return value && isIP(value)
    ? value
    : (request.socket?.remoteAddress ?? 'unknown');
}
