/**
 * In-memory sliding-window rate limiter.
 *
 * ⚠️ KNOWN LIMITATION: Because this stores counters in Node.js process memory,
 * it does NOT work correctly across multiple server instances (e.g. if you run
 * more than one Next.js worker or deploy to a horizontally-scaled platform like
 * Vercel with many serverless instances). Each instance would have an independent
 * counter, meaning the effective limit would be (LIMIT × number of instances).
 *
 * Fix when you scale: replace this store with a Redis-backed counter using
 * INCR + EXPIRE, or use a service like Upstash Rate Limit. For a single-instance
 * deployment (e.g. a single VPS or Railway container), this is fine for now.
 */

interface WindowEntry {
  count: number;
  windowStart: number;
}

// Global in-memory store: key → { count, windowStart }
const store = new Map<string, WindowEntry>();

// Periodically clean up expired entries to prevent memory leaks.
// Runs every 5 minutes.
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of store.entries()) {
    // Entries older than 1 hour are safe to discard
    if (now - entry.windowStart > 60 * 60 * 1000) {
      store.delete(key);
    }
  }
}, 5 * 60 * 1000);

export interface RateLimitResult {
  allowed: boolean;
  /** How many requests remain in the current window */
  remaining: number;
  /** Epoch ms when the current window resets */
  resetAt: number;
}

/**
 * Check and increment a sliding-window rate limit.
 *
 * @param key        Unique bucket key — typically "<endpoint>:<ip>" or "<endpoint>:<userId>"
 * @param limit      Maximum number of requests allowed per window
 * @param windowMs   Window duration in milliseconds
 */
export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
): RateLimitResult {
  const now = Date.now();
  const entry = store.get(key);

  if (!entry || now - entry.windowStart >= windowMs) {
    // Start a fresh window
    store.set(key, { count: 1, windowStart: now });
    return { allowed: true, remaining: limit - 1, resetAt: now + windowMs };
  }

  if (entry.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      resetAt: entry.windowStart + windowMs,
    };
  }

  entry.count += 1;
  return {
    allowed: true,
    remaining: limit - entry.count,
    resetAt: entry.windowStart + windowMs,
  };
}

/** Extract the best available IP from a Next.js Request object. */
export function getIp(req: Request): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
    req.headers.get('x-real-ip') ||
    'unknown'
  );
}

/** Build a standardised 429 response. */
export function tooManyRequestsResponse(message: string, resetAt: number): Response {
  return new Response(
    JSON.stringify({ error: message, retryAfter: Math.ceil((resetAt - Date.now()) / 1000) }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(Math.ceil((resetAt - Date.now()) / 1000)),
      },
    },
  );
}
