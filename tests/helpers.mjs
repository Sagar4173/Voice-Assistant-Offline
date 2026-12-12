import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/** Compiled output produced by `tsc -p tsconfig.test.json`. */
export function load(path) {
  return require(`../.test-build/${path}`);
}

export function makeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: undefined,
    chunks: [],
    ended: false,
    setHeader(name, value) {
      res.headers[name.toLowerCase()] = value;
    },
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(body) {
      res.body = body;
      res.ended = true;
      return res;
    },
    write(chunk) {
      res.chunks.push(chunk);
      return true;
    },
    end(chunk) {
      if (chunk !== undefined) res.chunks.push(chunk);
      res.ended = true;
    },
  };
  return res;
}

export function makeReq(options = {}) {
  const {
    method = "POST",
    headers = {},
    chunks = [],
    query = {},
    remoteAddress = "203.0.113.9",
  } = options;

  const req = {
    method,
    query,
    headers,
    socket: { remoteAddress },
    aborted: false,
  };

  req[Symbol.asyncIterator] = async function* iterate() {
    for (const chunk of chunks) {
      yield Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    }
  };

  return req;
}

export function jsonReq(payload, extra = {}) {
  return makeReq({
    headers: { "content-type": "application/json", ...(extra.headers ?? {}) },
    chunks: [JSON.stringify(payload)],
    ...extra,
    ...(extra.headers ? { headers: { "content-type": "application/json", ...extra.headers } } : {}),
  });
}

export function sseResponse(frames) {
  const encoder = new TextEncoder();
  const parts = frames.map((frame) =>
    encoder.encode(`data: ${JSON.stringify(frame)}\n\n`),
  );
  let index = 0;
  return {
    ok: true,
    status: 200,
    body: {
      getReader() {
        return {
          async read() {
            if (index < parts.length) {
              return { done: false, value: parts[index++] };
            }
            return { done: true, value: undefined };
          },
        };
      },
    },
  };
}

export function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  };
}

export function parseSse(chunks) {
  return chunks
    .join("")
    .split("\n\n")
    .filter((block) => block.startsWith("data: "))
    .map((block) => JSON.parse(block.slice(6)));
}
