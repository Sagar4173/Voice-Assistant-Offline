/**
 * HTTP-level hardening shared by both API routes: request ids, origin policy,
 * client identity and body-shape checks. Pure-ish helpers, no Next.js runtime
 * types, so each rule can be exercised directly with a plain object.
 *
 * Origin enforcement and client identity solve *different* problems.
 * A same-origin check keeps other websites from spending this deployment's
 * Gemini quota through a visitor's browser; it is not authentication. Any
 * non-browser client can send whatever `Origin` it likes, so a public
 * deployment still needs real authentication in front of these routes.
 */

import { randomUUID } from "crypto";
import type { ApiErrorCode } from "./errors";

export interface RequestLike {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}

export interface RequestFailure {
  ok: false;
  status: number;
  error: string;
  errorCode: ApiErrorCode;
  message: string;
}

export type CheckResult = { ok: true } | RequestFailure;

export function newRequestId(): string {
  try {
    return randomUUID();
  } catch {
    return `req_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }
}

function header(req: RequestLike, name: string): string | undefined {
  const value = req.headers[name] ?? req.headers[name.toLowerCase()];
  if (Array.isArray(value)) return value[0];
  return value;
}

function firstListValue(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const first = value.split(",")[0]?.trim();
  return first || undefined;
}

/**
 * The origin this request was addressed to. `APP_ORIGIN` pins it explicitly
 * (useful when a proxy rewrites `Host`); otherwise it is derived from the
 * forwarded host/proto, then from the `Host` header.
 */
export function requestOrigin(
  req: RequestLike,
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  const configured = env.APP_ORIGIN?.trim().replace(/\/+$/, "");
  if (configured) return configured;

  const host =
    firstListValue(header(req, "x-forwarded-host")) ?? header(req, "host");
  if (!host) return undefined;

  const proto =
    firstListValue(header(req, "x-forwarded-proto")) ??
    (env.NODE_ENV === "production" ? "https" : "http");

  return `${proto}://${host}`;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Same-origin policy for browser requests.
 *
 * - Cross-site and same-site browser requests are rejected outright.
 * - A browser request that carries an `Origin` must match this deployment,
 *   even when `Sec-Fetch-Site` says `same-origin`.
 * - A browser request with neither `Origin` nor `Sec-Fetch-*` is a script or a
 *   native client, not a page. In production those are rejected unless
 *   `API_ALLOW_NON_BROWSER=1`, which is only safe once the routes sit behind
 *   real authentication (an API key or a session check). See README.
 */
export function checkOrigin(
  req: RequestLike,
  env: Record<string, string | undefined> = process.env,
): CheckResult {
  const method = (req.method ?? "GET").toUpperCase();
  if (SAFE_METHODS.has(method)) return { ok: true };

  const origin = header(req, "origin");
  const fetchSite = header(req, "sec-fetch-site")?.toLowerCase();
  const expected = requestOrigin(req, env);

  const reject: RequestFailure = {
    ok: false,
    status: 403,
    error: "Origin not allowed",
    errorCode: "FORBIDDEN_ORIGIN",
    message: "This request did not come from this application.",
  };

  if (fetchSite === "cross-site" || fetchSite === "same-site") return reject;

  if (origin) {
    if (!expected) return reject;
    return normaliseOrigin(origin) === expected.toLowerCase()
      ? { ok: true }
      : reject;
  }

  if (fetchSite === "same-origin" || fetchSite === "none") {
    if (env.NODE_ENV === "production") return reject;
    return { ok: true };
  }

  const isBrowserRequest = fetchSite !== undefined;
  if (!isBrowserRequest && env.NODE_ENV !== "production") return { ok: true };
  if (env.API_ALLOW_NON_BROWSER === "1") return { ok: true };
  return reject;
}

function normaliseOrigin(value: string): string {
  try {
    return new URL(value).origin.toLowerCase();
  } catch {
    return value.trim().toLowerCase();
  }
}

/* ------------------------------------------------------------------ *
 * Client identity
 * ------------------------------------------------------------------ */

export interface ClientIdentity {
  /** Stable key for rate limiting, e.g. `ip:203.0.113.7`. */
  key: string;
  ip?: string;
  /** Where the ip came from, so logs can explain a throttled request. */
  source: "socket" | "forwarded" | "unknown";
}

/**
 * Who is calling.
 *
 * Deployment reality, in order of trust:
 * - Vercel sets `x-forwarded-for` itself and strips client-supplied values, so
 *   the header is trustworthy there even though no socket address is exposed.
 * - Self-hosted behind nginx/Caddy: the socket address is the proxy, so the
 *   header is only trustworthy when the proxy's own address is listed in
 *   `TRUSTED_PROXY_IPS`.
 * - Anything else: headers are attacker-controlled and are ignored.
 *
 * Set `TRUST_PROXY=1` when the platform owns the header (Vercel, Cloudflare
 * Pages, Fly). Set `TRUSTED_PROXY_IPS` for a self-hosted reverse proxy.
 */
export function resolveClientIdentity(
  req: RequestLike,
  env: Record<string, string | undefined> = process.env,
): ClientIdentity {
  const socketIp = req.socket?.remoteAddress;
  const trustedProxies = (env.TRUSTED_PROXY_IPS ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const trustForwarded =
    env.TRUST_PROXY === "1" ||
    trustedProxies.length > 0 ||
    Boolean(env.VERCEL);

  if (!trustForwarded) {
    return socketIp
      ? { key: `ip:${socketIp}`, ip: socketIp, source: "socket" }
      : { key: "ip:unknown", source: "unknown" };
  }

  // Only believe the header when the peer is a proxy we trust, unless the
  // platform is known to overwrite it (TRUST_PROXY / Vercel).
  const platformTrustsHeader = env.TRUST_PROXY === "1" || Boolean(env.VERCEL);
  if (!platformTrustsHeader && socketIp && !isTrusted(socketIp, trustedProxies)) {
    return { key: `ip:${socketIp}`, ip: socketIp, source: "socket" };
  }

  const forwarded = (header(req, "x-forwarded-for") ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

  // Right to left: skip our own proxies, the first other address is the client.
  for (let i = forwarded.length - 1; i >= 0; i -= 1) {
    const candidate = forwarded[i];
    if (isTrusted(candidate, trustedProxies)) continue;
    return { key: `ip:${candidate}`, ip: candidate, source: "forwarded" };
  }

  const realIp = header(req, "x-real-ip")?.trim();
  if (realIp) return { key: `ip:${realIp}`, ip: realIp, source: "forwarded" };

  if (socketIp) return { key: `ip:${socketIp}`, ip: socketIp, source: "socket" };
  return { key: "ip:unknown", source: "unknown" };
}

/** Exact IPv4/IPv6 match, or IPv4 CIDR containment. */
export function isTrusted(ip: string, trusted: string[]): boolean {
  const clean = ip.replace(/^::ffff:/, "");
  return trusted.some((entry) => {
    const rule = entry.replace(/^::ffff:/, "");
    if (!rule.includes("/")) return rule === clean;
    const [base, bitsRaw] = rule.split("/");
    const bits = Number(bitsRaw);
    const baseNum = ipv4ToInt(base);
    const ipNum = ipv4ToInt(clean);
    if (baseNum === undefined || ipNum === undefined) return false;
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false;
    if (bits === 0) return true;
    const mask = bits === 32 ? 0xffffffff : (0xffffffff << (32 - bits)) >>> 0;
    return ((baseNum & mask) >>> 0) === ((ipNum & mask) >>> 0);
  });
}

function ipv4ToInt(value: string): number | undefined {
  const parts = value.split(".");
  if (parts.length !== 4) return undefined;
  let result = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return undefined;
    const octet = Number(part);
    if (octet > 255) return undefined;
    result = (result << 8) + octet;
  }
  return result >>> 0;
}

/* ------------------------------------------------------------------ *
 * Body handling
 * ------------------------------------------------------------------ */

export function checkJsonContentType(req: RequestLike): CheckResult {
  const raw = header(req, "content-type")?.toLowerCase() ?? "";
  if (raw.includes("application/json") || raw.includes("+json")) {
    return { ok: true };
  }
  return {
    ok: false,
    status: 415,
    error: "Unsupported media type",
    errorCode: "UNSUPPORTED_MEDIA_TYPE",
    message: "Send a JSON body with Content-Type: application/json.",
  };
}

/** Next's body parser throws this when the payload exceeds `sizeLimit`. */
export function isBodyTooLargeError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { type?: string; statusCode?: number; status?: number };
  return (
    candidate.type === "entity.too.large" ||
    candidate.statusCode === 413 ||
    candidate.status === 413
  );
}

export function bodyTooLargeFailure(): RequestFailure {
  return {
    ok: false,
    status: 413,
    error: "Payload too large",
    errorCode: "PAYLOAD_TOO_LARGE",
    message: "The request body is too large.",
  };
}

function invalidJsonFailure(detail = "Request body is not valid JSON."): RequestFailure {
  return {
    ok: false,
    status: 400,
    error: "Invalid request",
    errorCode: "INVALID_JSON",
    message: detail,
  };
}

export type JsonBodyResult = { ok: true; value: unknown } | RequestFailure;

/**
 * Reads and parses the request body with a hard byte ceiling.
 *
 * The routes disable Next's built-in body parser so that an oversized or
 * malformed body still gets our standard error envelope instead of Next's
 * plain-text 413/400, and so the ceiling is enforced while reading rather than
 * after the whole payload is buffered.
 */
export async function readJsonBody(
  req: RequestLike & Partial<AsyncIterable<Buffer | string>>,
  maxBytes: number,
): Promise<JsonBodyResult> {
  if (typeof req[Symbol.asyncIterator] !== "function") {
    return invalidJsonFailure("Unable to read the request body.");
  }

  const chunks: Buffer[] = [];
  let total = 0;

  try {
    for await (const chunk of req as AsyncIterable<Buffer | string>) {
      const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      total += buffer.length;
      if (total > maxBytes) return bodyTooLargeFailure();
      chunks.push(buffer);
    }
  } catch {
    return invalidJsonFailure("Unable to read the request body.");
  }

  if (total === 0) return invalidJsonFailure("Request body is empty.");

  const raw = Buffer.concat(chunks).toString("utf8");
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return invalidJsonFailure();
  }
}

interface NodeEmitterLike {
  on?: (event: string, listener: () => void) => unknown;
  removeListener?: (event: string, listener: () => void) => unknown;
}

interface NodeResponseLike extends NodeEmitterLike {
  writableEnded?: boolean;
  destroyed?: boolean;
}

/**
 * Calls `onDisconnect` when the client goes away mid-request, and returns a
 * function that detaches the listeners again.
 *
 * Only a response that closed before it was finished counts: `close` fires
 * after every normal response too, so `writableEnded` is the discriminator.
 * Objects without an EventEmitter surface (the test doubles) are a no-op.
 */
export function trackClientDisconnect(
  req: unknown,
  res: unknown,
  onDisconnect: () => void,
): () => void {
  const request = req as NodeEmitterLike | undefined;
  const response = res as NodeResponseLike | undefined;

  let fired = false;
  let attached = false;
  const fire = () => {
    if (fired) return;
    fired = true;
    onDisconnect();
  };
  const onAborted = () => fire();
  const onClose = () => {
    if (!response?.writableEnded) fire();
  };

  request?.on?.("aborted", onAborted);
  response?.on?.("close", onClose);
  attached = true;

  return () => {
    if (!attached) return;
    attached = false;
    request?.removeListener?.("aborted", onAborted);
    response?.removeListener?.("close", onClose);
  };
}
