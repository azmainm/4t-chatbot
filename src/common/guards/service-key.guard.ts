import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { timingSafeEqual } from 'crypto';
import type { Request } from 'express';
import { ALWAYS_REQUIRE_SERVICE_KEY } from './service-key.decorator';

/** Header the CRM backend sends with the shared service key. */
export const SERVICE_KEY_HEADER = 'x-chatbot-key';

/** Businesses whose knowledge base needs the key when no list is configured. */
const DEFAULT_PROTECTED_BUSINESSES = ['crm'];

/**
 * Keeps private knowledge bases behind a shared service key.
 *
 * A request needs a valid `x-chatbot-key` when its route is marked with
 * `@RequireServiceKey()`, or when its `businessId` or `collectionName` belongs to a
 * protected business (`CHATBOT_PROTECTED_BUSINESSES`, default `crm`; a collection
 * counts when it is that name or starts with `<name>_`). Public website bots
 * (e.g. `fourtrades`) stay open. With no `CHATBOT_SERVICE_KEY` set, every
 * protected request is refused: the service never fails open.
 */
@Injectable()
export class ServiceKeyGuard implements CanActivate {
  private readonly logger = new Logger(ServiceKeyGuard.name);
  private readonly serviceKey: string;
  private readonly protectedBusinesses: string[];

  constructor(
    config: ConfigService,
    private readonly reflector: Reflector,
  ) {
    this.serviceKey = config.get<string>('CHATBOT_SERVICE_KEY') ?? '';
    this.protectedBusinesses = parseBusinessList(
      config.get<string>('CHATBOT_PROTECTED_BUSINESSES'),
    );
    if (!this.serviceKey) {
      this.logger.warn(
        'CHATBOT_SERVICE_KEY is not set; requests for protected businesses will be refused',
      );
    }
  }

  canActivate(context: ExecutionContext): boolean {
    const isAlwaysProtected = this.reflector.getAllAndOverride<boolean>(
      ALWAYS_REQUIRE_SERVICE_KEY,
      [context.getHandler(), context.getClass()],
    );
    const request = context.switchToHttp().getRequest<Request>();
    if (!isAlwaysProtected && !this.isProtectedRequest(request)) return true;

    const sent = request.headers[SERVICE_KEY_HEADER];
    if (typeof sent === 'string' && this.isValidKey(sent)) return true;
    throw new UnauthorizedException('A valid service key is required');
  }

  private isProtectedRequest(request: Request): boolean {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const params = (request.params ?? {}) as Record<string, unknown>;
    const names = [
      body.businessId,
      body.collectionName,
      params.businessId,
      params.collectionName,
    ];
    return names.some(
      (name) => typeof name === 'string' && this.isProtectedName(name),
    );
  }

  private isProtectedName(name: string): boolean {
    const lower = name.trim().toLowerCase();
    return this.protectedBusinesses.some(
      (business) => lower === business || lower.startsWith(`${business}_`),
    );
  }

  private isValidKey(sent: string): boolean {
    if (!this.serviceKey) return false;
    const expected = Buffer.from(this.serviceKey);
    const actual = Buffer.from(sent);
    return (
      expected.length === actual.length && timingSafeEqual(expected, actual)
    );
  }
}

/** Splits a comma-separated list of business ids; falls back to the default list. */
export function parseBusinessList(raw: string | undefined): string[] {
  const names = (raw ?? '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  return names.length > 0 ? names : DEFAULT_PROTECTED_BUSINESSES;
}
