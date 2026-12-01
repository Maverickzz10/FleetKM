import type { NextFunction, Request, Response } from 'express';

export interface RateLimitOptions {
  name: string;
  windowMs: number;
  maxRequests: number;
  keyGenerator?: (req: Request) => string;
  skip?: (req: Request) => boolean;
}

interface BucketEntry {
  count: number;
  resetAt: number;
}

const stores = new Map<string, Map<string, BucketEntry>>();

export function getClientIp(req: Request): string {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  return ip.replace(/^::ffff:/, '');
}

export function clearRateLimitStores(): void {
  for (const store of stores.values()) {
    store.clear();
  }
}

export function createRateLimitMiddleware(options: RateLimitOptions) {
  let store = stores.get(options.name);
  if (!store) {
    store = new Map<string, BucketEntry>();
    stores.set(options.name, store);
  }

  return (req: Request, res: Response, next: NextFunction): void => {
    if (options.skip?.(req)) {
      next();
      return;
    }

    const now = Date.now();
    // Opportunistic prune if store grows large
    if (store.size > 5000) {
      for (const [k, entry] of store.entries()) {
        if (entry.resetAt <= now) {
          store.delete(k);
        }
      }
    }

    const key = options.keyGenerator ? options.keyGenerator(req) : getClientIp(req);
    const existing = store.get(key);

    if (!existing || existing.resetAt <= now) {
      store.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    if (existing.count >= options.maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: `Too many attempts. Please wait ${retryAfterSeconds} seconds and try again.`,
        code: 'RATE_LIMITED',
      });
      return;
    }

    existing.count += 1;
    next();
  };
}
