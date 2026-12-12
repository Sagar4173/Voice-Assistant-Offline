import { test } from "node:test";
import assert from "node:assert/strict";
import { load, makeReq } from "./helpers.mjs";

const {
  checkOrigin,
  requestOrigin,
  resolveClientIdentity,
  isTrusted,
  checkJsonContentType,
  readJsonBody,
  isBodyTooLargeError,
  bodyTooLargeFailure,
  newRequestId,
} = load("lib/api/request.js");

const prod = { NODE_ENV: "production" };
const dev = { NODE_ENV: "development" };

function post(headers) {
  return makeReq({ method: "POST", headers });
}

test("origin: safe methods always pass", () => {
  for (const method of ["GET", "HEAD", "OPTIONS"]) {
    const result = checkOrigin(makeReq({ method, headers: {} }), prod);
    assert.equal(result.ok, true, method);
  }
});

test("origin: a matching same-origin browser request passes in production", () => {
  const req = post({
    host: "app.example.com",
    origin: "https://app.example.com",
    "sec-fetch-site": "same-origin",
  });
  assert.equal(checkOrigin(req, prod).ok, true);
});

test("origin: cross-site and same-site are rejected outright", () => {
  for (const site of ["cross-site", "same-site"]) {
    const req = post({
      host: "app.example.com",
      origin: "https://app.example.com",
      "sec-fetch-site": site,
    });
    const result = checkOrigin(req, prod);
    assert.equal(result.ok, false);
    assert.equal(result.status, 403);
    assert.equal(result.errorCode, "FORBIDDEN_ORIGIN");
  }
});

test("origin: a mismatched Origin is rejected even when Sec-Fetch-Site claims same-origin", () => {
  const req = post({
    host: "app.example.com",
    origin: "https://attacker.example",
    "sec-fetch-site": "same-origin",
  });
  const result = checkOrigin(req, prod);
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "FORBIDDEN_ORIGIN");
});

test("origin: a browser request with no Origin is rejected in production", () => {
  for (const site of ["same-origin", "none"]) {
    const req = post({ host: "app.example.com", "sec-fetch-site": site });
    assert.equal(checkOrigin(req, prod).ok, false, site);
  }
});

test("origin: non-browser clients are rejected in production unless explicitly allowed", () => {
  const req = post({ host: "app.example.com" });
  assert.equal(checkOrigin(req, prod).ok, false);
  assert.equal(checkOrigin(req, { ...prod, API_ALLOW_NON_BROWSER: "1" }).ok, true);
  assert.equal(checkOrigin(req, dev).ok, true);
});

test("origin: APP_ORIGIN pins the expected origin", () => {
  const req = post({ host: "internal:3000", origin: "https://public.example" });
  const env = { ...prod, APP_ORIGIN: "https://public.example/" };
  assert.equal(requestOrigin(req, env), "https://public.example");
  assert.equal(checkOrigin(req, env).ok, true);
});

test("origin: expected origin prefers forwarded host and proto", () => {
  const req = makeReq({
    headers: { "x-forwarded-host": "app.example.com", "x-forwarded-proto": "https" },
  });
  assert.equal(requestOrigin(req, prod), "https://app.example.com");
});

test("origin: a missing Host yields no expected origin and a rejection", () => {
  assert.equal(requestOrigin(makeReq({ headers: {} }), prod), undefined);
  assert.equal(checkOrigin(post({ origin: "https://x.example" }), prod).ok, false);
});

test("origin: case and default port do not cause false mismatches", () => {
  const req = post({ host: "App.Example.com", origin: "https://app.example.com/" });
  assert.equal(checkOrigin(req, prod).ok, true);
});

test("client ip: untrusted deployment uses the socket address and ignores headers", () => {
  const req = makeReq({
    headers: { "x-forwarded-for": "1.2.3.4" },
    remoteAddress: "203.0.113.9",
  });
  const identity = resolveClientIdentity(req, {});
  assert.equal(identity.source, "socket");
  assert.equal(identity.key, "ip:203.0.113.9");
});

test("client ip: without any address the key is ip:unknown", () => {
  const req = makeReq();
  req.socket = {};
  assert.equal(resolveClientIdentity(req, {}).key, "ip:unknown");
});

test("client ip: TRUST_PROXY walks x-forwarded-for right to left", () => {
  const req = makeReq({
    headers: { "x-forwarded-for": "198.51.100.7, 10.0.0.2" },
    remoteAddress: "10.0.0.1",
  });
  const identity = resolveClientIdentity(req, { TRUST_PROXY: "1" });
  assert.equal(identity.source, "forwarded");
  assert.equal(identity.key, "ip:10.0.0.2");
});

test("client ip: trusted proxy CIDRs are skipped while walking the chain", () => {
  const req = makeReq({
    headers: { "x-forwarded-for": "198.51.100.7, 10.0.0.2" },
    remoteAddress: "10.0.0.1",
  });
  const identity = resolveClientIdentity(req, {
    TRUSTED_PROXY_IPS: "10.0.0.0/8",
  });
  assert.equal(identity.key, "ip:198.51.100.7");
});

test("client ip: headers are ignored when the peer is not a trusted proxy", () => {
  const req = makeReq({
    headers: { "x-forwarded-for": "1.2.3.4" },
    remoteAddress: "203.0.113.9",
  });
  const identity = resolveClientIdentity(req, { TRUSTED_PROXY_IPS: "10.0.0.0/8" });
  assert.equal(identity.source, "socket");
  assert.equal(identity.key, "ip:203.0.113.9");
});

test("client ip: VERCEL and x-real-ip fallbacks", () => {
  const vercel = makeReq({ headers: { "x-real-ip": "198.51.100.9" }, remoteAddress: "10.0.0.1" });
  assert.equal(resolveClientIdentity(vercel, { VERCEL: "1" }).key, "ip:198.51.100.9");

  const forwardedOnly = makeReq({ headers: {}, remoteAddress: "10.0.0.1" });
  assert.equal(resolveClientIdentity(forwardedOnly, { TRUST_PROXY: "1" }).source, "socket");
});

test("isTrusted handles exact IPv4, IPv6, IPv4-mapped and CIDR rules", () => {
  assert.equal(isTrusted("10.0.0.5", ["10.0.0.5"]), true);
  assert.equal(isTrusted("10.0.0.6", ["10.0.0.5"]), false);
  assert.equal(isTrusted("10.1.2.3", ["10.0.0.0/8"]), true);
  assert.equal(isTrusted("11.1.2.3", ["10.0.0.0/8"]), false);
  assert.equal(isTrusted("203.0.113.9", ["0.0.0.0/0"]), true);
  assert.equal(isTrusted("::ffff:10.0.0.5", ["10.0.0.5"]), true);
  assert.equal(isTrusted("::1", ["10.0.0.0/8"]), false);
  assert.equal(isTrusted("10.0.0.5", ["10.0.0.0/33"]), false);
});

test("content type: JSON and +json pass, everything else is a 415", () => {
  assert.equal(checkJsonContentType(makeReq({ headers: { "content-type": "application/json" } })).ok, true);
  assert.equal(checkJsonContentType(makeReq({ headers: { "content-type": "application/json; charset=utf-8" } })).ok, true);
  assert.equal(checkJsonContentType(makeReq({ headers: { "content-type": "application/ld+json" } })).ok, true);

  for (const value of [undefined, "text/plain", "application/x-www-form-urlencoded"]) {
    const headers = value ? { "content-type": value } : {};
    const result = checkJsonContentType(makeReq({ headers }));
    assert.equal(result.ok, false, String(value));
    assert.equal(result.errorCode, "UNSUPPORTED_MEDIA_TYPE");
    assert.equal(result.status, 415);
  }
});

test("body: parses JSON within the byte ceiling", async () => {
  const req = makeReq({ chunks: ['{"message":"hi"}'] });
  const result = await readJsonBody(req, 1024);
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, { message: "hi" });
});

test("body: accepts a payload of exactly maxBytes", async () => {
  const raw = JSON.stringify({ message: "hi" });
  const result = await readJsonBody(makeReq({ chunks: [raw] }), Buffer.byteLength(raw));
  assert.equal(result.ok, true);
});

test("body: rejects one byte over the ceiling with 413", async () => {
  const raw = JSON.stringify({ message: "hi" });
  const result = await readJsonBody(makeReq({ chunks: [raw] }), Buffer.byteLength(raw) - 1);
  assert.equal(result.ok, false);
  assert.equal(result.status, 413);
  assert.equal(result.errorCode, "PAYLOAD_TOO_LARGE");
});

test("body: stops reading as soon as the ceiling is crossed", async () => {
  let pulled = 0;
  const req = {
    headers: {},
    [Symbol.asyncIterator]: async function* iterate() {
      for (let i = 0; i < 100; i += 1) {
        pulled += 1;
        yield Buffer.alloc(64, 0x61);
      }
    },
  };
  const result = await readJsonBody(req, 128);
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "PAYLOAD_TOO_LARGE");
  assert.ok(pulled < 100, `pulled ${pulled}`);
});

test("body: empty and malformed bodies are 400 INVALID_JSON", async () => {
  const empty = await readJsonBody(makeReq({ chunks: [] }), 1024);
  assert.equal(empty.errorCode, "INVALID_JSON");
  assert.match(empty.message, /empty/i);

  const malformed = await readJsonBody(makeReq({ chunks: ["{nope"] }), 1024);
  assert.equal(malformed.status, 400);
  assert.equal(malformed.errorCode, "INVALID_JSON");
});

test("body: a stream that throws is reported as unreadable, not a crash", async () => {
  const req = {
    headers: {},
    [Symbol.asyncIterator]: async function* iterate() {
      yield Buffer.from("{");
      throw new Error("socket hang up");
    },
  };
  const result = await readJsonBody(req, 1024);
  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
});

test("body: a request without an async iterator is rejected", async () => {
  const result = await readJsonBody({ headers: {} }, 1024);
  assert.equal(result.ok, false);
  assert.equal(result.errorCode, "INVALID_JSON");
});

test("isBodyTooLargeError recognises parser 413s only", () => {
  assert.equal(isBodyTooLargeError({ statusCode: 413 }), true);
  assert.equal(isBodyTooLargeError({ status: 413 }), true);
  assert.equal(isBodyTooLargeError({ statusCode: 400 }), false);
  assert.equal(isBodyTooLargeError(null), false);
  assert.equal(bodyTooLargeFailure().errorCode, "PAYLOAD_TOO_LARGE");
});

test("newRequestId is unique per call", () => {
  const ids = new Set(Array.from({ length: 200 }, () => newRequestId()));
  assert.equal(ids.size, 200);
});
