// Independent-origin Cloudflare Worker template for `https://monoid.link`.
//
// Security invariants:
// 1. Proxies ONLY `/api/v1/*`, `/v1/ws`, `/healthz` and the line of `/pair` (`pairLine`) to the hardcoded Service Binding
//    `MONOID_LINK_SERVER` targeting named entrypoint `WebProxyEntrypoint`
//    (`export class WebProxyEntrypoint extends WorkerEntrypoint<Env>` on `monoid-link-server`).
//    Paths like `/cli/*`, `/internal/*`, `/api/v1/admin/*`, `/openapi.json`, `/SKILL.md`
//    are never proxied (404). `/cli/v<version>/<file>` is the site's own: the command line it was built with.
// 2. `WebProxyEntrypoint` is unreachable from the public internet — only Service Binding
//    calls can reach it, so no shared proxy secret is needed. This Worker still strips any
//    inbound `X-Monoid-Client-IP` header before injecting `CF-Connecting-IP`.
// 3. Serves all HTML/JS/Wasm/CSS assets with strict zero-inline CSP and `Referrer-Policy: no-referrer`.

export interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface Env {
  ASSETS: Fetcher;
  MONOID_LINK_SERVER: Fetcher;
}

const SECURITY_HEADERS: ReadonlyArray<readonly [string, string]> = [
  [
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'none'; style-src 'self'; connect-src 'self' wss://monoid.link https://salix.comma.surf https://monoid.stream wss://monoid.stream https://*.pop.monoid.stream wss://*.pop.monoid.stream; img-src 'self' data:; font-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
  ],
  ["Strict-Transport-Security", "max-age=31536000"],
  ["X-Frame-Options", "DENY"],
  ["X-Content-Type-Options", "nosniff"],
  ["Referrer-Policy", "no-referrer"],
  ["Cross-Origin-Opener-Policy", "same-origin"],
];

const HEADER_FORWARDED_IP = "x-monoid-client-ip";

const ALLOWED_API_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);
const HASHED_ASSET_RE = /^\/assets\/[0-9a-f]{12,}\/[^/]+$/;
const CLI_FILE_RE = /^\/cli\/v\d+\.\d+\.\d+\/(?:monoid-link-[a-z0-9-]+(?:\.exe)?|SHA256SUMS)$/;
const APK_RE = /^\/app\/monoid-link-\d+\.\d+\.\d+\.apk$/;
const FOR_GOOD = "public, max-age=31536000, immutable, no-transform";
const ASKED_AGAIN = "public, max-age=0, must-revalidate, no-transform";
// The files that are taken away from here. A file of a version never changes.
const TAKEN_AWAY: ReadonlyArray<readonly [RegExp, string, string]> = [
  // The command line for a person's AI, and what installs it: shown as text to whoever wants to read it first.
  [CLI_FILE_RE, "application/octet-stream", FOR_GOOD],
  [/^\/install\.(?:sh|ps1)$/, "text/plain; charset=utf-8", ASKED_AGAIN],
  // The app for Android, and what it asks to find out whether there is a newer one.
  [APK_RE, "application/vnd.android.package-archive", FOR_GOOD],
  [/^\/app\/android\.json$/, "application/json", ASKED_AGAIN],
];
const PART_RE = /^bytes=(\d+)-(\d*)$/;
const PAIR_ROOM_RE = /^[0-9a-f]{32}$/;
const PAGE_HEADERS = [
  ["Cache-Control", ASKED_AGAIN],
  ["Vary", "Accept-Encoding"],
] as const;
// The page that gives out the app. The site has it only while it has an app to give out.
const DOWNLOAD = "/app/download";
const DOWNLOAD_HEADERS = [
  ...PAGE_HEADERS,
  // (that file has no ending that says what it is)
  ["Content-Type", "text/html; charset=utf-8"],
] as const;
// What is shown at an address that is not the name of its file.
const SHOWN_AT = new Map([
  // The front page reads the reply to a web sign-in from its own address.
  ["/signed-in", "/"],
  ["/privacy", "/"],
  // Which app may open the links of this site. No file of the site has a name that begins with a dot.
  ["/.well-known/assetlinks.json", "/assetlinks.json"],
  // The files of the app are in a folder of this name.
  ["/app", DOWNLOAD],
  ["/app/", DOWNLOAD],
]);
// A browser caches a page under its whole address. Both sign-in replies arrive in the query.
const SIGN_IN_CACHE = ["Cache-Control", "no-store, no-transform"] as const;
const WEB_SIGNED_IN_HEADERS = [SIGN_IN_CACHE, ["Vary", "Accept-Encoding"]] as const;
// Where signing in for the app ends. The phone opens the app there. Its browser shows a page where it does not.
const SIGNED_IN = "/app/signed-in";
const SIGNED_IN_HEADERS = [
  SIGN_IN_CACHE,
  // (that file has no ending that says what it is)
  ["Content-Type", "text/html; charset=utf-8"],
] as const;

function contentTypeForAsset(pathname: string): string | null {
  if (pathname.endsWith(".wasm")) return "application/wasm";
  if (pathname.endsWith(".js") || pathname.endsWith(".mjs")) return "text/javascript; charset=utf-8";
  if (pathname.endsWith(".css")) return "text/css; charset=utf-8";
  if (pathname.endsWith(".svg")) return "image/svg+xml";
  if (pathname.endsWith(".webp")) return "image/webp";
  if (pathname.endsWith(".woff2")) return "font/woff2";
  return null;
}

function isCompressibleAsset(pathname: string): boolean {
  return (
    pathname.endsWith(".wasm") ||
    pathname.endsWith(".js") ||
    pathname.endsWith(".mjs") ||
    pathname.endsWith(".css") ||
    pathname.endsWith(".svg")
  );
}

function acceptsBrotli(header: string | null): boolean {
  if (!header) return false;
  for (const part of header.split(",")) {
    const segs = part.trim().toLowerCase().split(";");
    const enc = segs[0]?.trim();
    if (enc !== "br") continue;
    let q = 1;
    for (let i = 1; i < segs.length; i++) {
      const m = segs[i]?.trim().match(/^q=([0-9.]+)$/);
      if (m) q = Number(m[1]);
    }
    return Number.isFinite(q) && q > 0;
  }
  return false;
}

/**
 * The line two devices of one person meet on, by a code one of them shows: what is asked for there, written anew, so that
 * nothing else of the address goes on. No other room of the relay is reached from here.
 */
function pairLine(url: URL, method: string): string | null {
  const asked = url.searchParams;
  const room = asked.get("room_id") ?? "";
  const role = asked.get("role");
  const is =
    url.pathname === "/v2/ws" &&
    method === "GET" &&
    [...asked.keys()].sort().join() === "kind,role,room_id" &&
    asked.get("kind") === "session" &&
    PAIR_ROOM_RE.test(room) &&
    (role === "app" || role === "daemon");
  return is ? `/v2/ws?kind=session&room_id=${room}&role=${role}` : null;
}

function isAllowedProxyPath(pathname: string, method: string): boolean {
  if (pathname === "/healthz") {
    return method === "GET" || method === "HEAD";
  }
  if (pathname === "/v1/ws") {
    return method === "GET";
  }
  if (pathname.startsWith("/api/v1/")) {
    return ALLOWED_API_METHODS.has(method);
  }
  return false;
}

function isBlockedRelayPath(pathname: string): boolean {
  return (
    pathname === "/cli" ||
    (pathname.startsWith("/cli/") && !CLI_FILE_RE.test(pathname)) ||
    pathname === "/internal" ||
    pathname.startsWith("/internal/") ||
    pathname === "/api/v1/admin" ||
    pathname.startsWith("/api/v1/admin/") ||
    pathname === "/openapi.json" ||
    pathname === "/SKILL.md" ||
    pathname === "/v2/ws"
  );
}

function withSecurityHeaders(resp: Response, extra?: ReadonlyArray<readonly [string, string]>): Response {
  const headers = new Headers(resp.headers);
  for (const [k, v] of SECURITY_HEADERS) {
    headers.set(k, v);
  }
  if (extra) {
    for (const [k, v] of extra) {
      headers.set(k, v);
    }
  }
  const init: ResponseInit & { encodeBody?: "automatic" | "manual" } = {
    status: resp.status,
    statusText: resp.statusText,
    headers,
  };
  // Preserve pre-compressed (`.br`) or already-encoded upstream bodies without double-encoding in workerd.
  if (headers.get("content-encoding")) {
    init.encodeBody = "manual";
  }
  return new Response(resp.body, init);
}

/** (of the Workers runtime: says how long its body is, and breaks off if it turns out otherwise) */
declare class FixedLengthStream extends TransformStream<Uint8Array, Uint8Array> {
  constructor(length: number);
}

/** What stands from `from` to right before `to`. No more is read than that takes. */
function cut(body: ReadableStream<Uint8Array>, from: number, to: number): ReadableStream<Uint8Array> {
  const reader = body.getReader({ mode: "byob" });
  let at = 0;
  const part = new ReadableStream<Uint8Array>({
    async pull(out) {
      while (at < to) {
        const { value: piece } = await reader.read(new Uint8Array(Math.min((at < from ? from : to) - at, 1 << 16)));
        if (!piece?.length) throw new Error("the file is shorter than was written down");
        at += piece.length;
        if (at > from) return out.enqueue(piece);
      }
      out.close();
      await reader.cancel();
    },
    cancel: why => reader.cancel(why),
  }, { highWaterMark: 0 });
  return part.pipeThrough(new FixedLengthStream(to - from));
}

/** How many bytes the app at `pathname` has. The host of the files does not tell the Worker that: the build wrote it down. */
async function sizeOfApp(files: Fetcher, { origin, pathname }: URL): Promise<number> {
  const says = await files.fetch(new Request(`${origin}/app/android.json`));
  const app: { version?: string; bytes?: number } = says.ok ? await says.json() : {};
  return pathname === `/app/monoid-link-${app.version}.apk` ? app.bytes ?? 0 : 0;
}

/**
 * The app, to whoever may have a part of it. It is large for the network of a phone, and the host of the files gives them only
 * whole: what a download that broke off still lacks is cut out here, so that it goes on from where it was.
 */
async function appFrom(request: Request, files: Fetcher, url: URL): Promise<Response> {
  const forFile = new Headers(request.headers);
  for (const name of ["range", "if-range", "if-match"]) forFile.delete(name);
  const whole = await files.fetch(new Request(request, { headers: forFile }));
  if (whole.status !== 200) return whole;

  const headers = new Headers(whole.headers);
  headers.set("Accept-Ranges", "bytes");
  const none = (status: number) => {
    void whole.body?.cancel();
    headers.delete("Content-Length");
    return new Response(null, { status, headers });
  };
  // A part goes only with parts of the very same file. Whoever has another gets this one whole, or nothing if they say so.
  const tag = headers.get("etag");
  const only = request.headers.get("if-match");
  if (only && only !== "*" && !only.split(",").some(one => one.trim() === tag)) return none(412);
  const [, first, last] = PART_RE.exec(request.headers.get("range") ?? "") ?? [];
  const same = (request.headers.get("if-range") ?? tag) === tag;
  const size = first && same && whole.body ? await sizeOfApp(files, url) : 0;
  const from = Number(first);
  const to = last ? Math.min(Number(last) + 1, size) : size;
  if (size && from >= size) {
    headers.set("Content-Range", `bytes */${size}`);
    return none(416);
  }
  if (!whole.body || !(from < to)) return new Response(whole.body, { headers });
  headers.set("Content-Range", `bytes ${from}-${to - 1}/${size}`);
  headers.set("Content-Length", String(to - from));
  return new Response(cut(whole.body, from, to), { status: 206, headers });
}

function jsonNotFound(): Response {
  return withSecurityHeaders(
    new Response(JSON.stringify({ error: "not_found" }), {
      status: 404,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    }),
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.protocol === "http:" && url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {
      url.protocol = "https:";
      return withSecurityHeaders(Response.redirect(url.toString(), 301));
    }
    const { pathname } = url;

    const pair = pairLine(url, request.method);
    if (isBlockedRelayPath(pathname) && !pair) {
      return jsonNotFound();
    }

    if (pair || isAllowedProxyPath(pathname, request.method)) {
      const headers = new Headers(request.headers);
      // Always strip client-supplied IP header before forwarding real CF-Connecting-IP.
      headers.delete(HEADER_FORWARDED_IP);

      const clientIp = request.headers.get("cf-connecting-ip");
      if (clientIp && clientIp.length > 0) {
        headers.set(HEADER_FORWARDED_IP, clientIp);
      }

      const targetUrl = `https://monoid-link-server.internal${pair ?? url.pathname + url.search}`;
      const isBodyless = request.method === "GET" || request.method === "HEAD";
      const proxied = new Request(targetUrl, {
        method: request.method,
        headers,
        body: isBodyless ? undefined : request.body,
        redirect: "manual",
      });

      const upstream = await env.MONOID_LINK_SERVER.fetch(proxied);
      // Preserve WebSocket 101 upgrades unmodified.
      if (upstream.status === 101) {
        return upstream;
      }
      return withSecurityHeaders(upstream);
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return jsonNotFound();
    }

    if (pathname.endsWith(".br")) {
      return jsonNotFound();
    }

    if (HASHED_ASSET_RE.test(pathname)) {
      const assetType = contentTypeForAsset(pathname);
      if (isCompressibleAsset(pathname) && acceptsBrotli(request.headers.get("accept-encoding"))) {
        const brResp = await env.ASSETS.fetch(new Request(`${url.origin}${pathname}.br`, { method: request.method }));
        if (brResp.ok) {
          const extra: Array<readonly [string, string]> = [
            ["Content-Encoding", "br"],
            ["Vary", "Accept-Encoding"],
            ["Cache-Control", "public, max-age=31536000, immutable"],
          ];
          if (assetType) {
            extra.push(["Content-Type", assetType]);
          }
          return withSecurityHeaders(brResp, extra);
        }
      }
      const assetResp = await env.ASSETS.fetch(request);
      // The /assets/* rule also matches a miss. A rollback can restore this exact URL.
      const extra: Array<readonly [string, string]> = [
        ["Vary", "Accept-Encoding"],
        ["Cache-Control", assetResp.ok || assetResp.status === 304 ? "public, max-age=31536000, immutable" : "no-store"],
      ];
      if (assetType && assetResp.ok) {
        extra.push(["Content-Type", assetType]);
      }
      return withSecurityHeaders(assetResp, extra);
    }

    const taken = TAKEN_AWAY.find(([name]) => name.test(pathname));
    if (taken) {
      const isApp = APK_RE.test(pathname);
      const fileResp = await (isApp ? appFrom(request, env.ASSETS, url) : env.ASSETS.fetch(request));
      if (fileResp.ok || fileResp.status === 304) {
        return withSecurityHeaders(fileResp, [["Content-Type", taken[1]], ["Cache-Control", taken[2]]]);
      }
      if (fileResp.status === 412 || fileResp.status === 416) {
        return withSecurityHeaders(fileResp, [["Cache-Control", "no-store"]]);
      }
      // (whoever kept the address of an older app is shown where the newest is)
      return isApp
        ? withSecurityHeaders(Response.redirect(`${url.origin}/app`, 302), [["Cache-Control", "no-store"]])
        : jsonNotFound();
    }

    const at = SHOWN_AT.get(pathname) ?? pathname;
    const pageHeaders = pathname === "/signed-in" ? WEB_SIGNED_IN_HEADERS : PAGE_HEADERS;
    // Use the browser's original encoding list if the edge rewrote the header.
    // Keep conditional requests so a return visit can still cost no body at all.
    const page = at === "/" ? "/index.html.br" : at === "/join" || at === "/pair" ? at + ".html.br" : null;
    const cf = (request as Request & { cf?: { clientAcceptEncoding?: string | null } }).cf;
    if (page && !request.headers.has("range") &&
        acceptsBrotli(cf?.clientAcceptEncoding ?? request.headers.get("accept-encoding"))) {
      const packed = await env.ASSETS.fetch(new Request(url.origin + page, request));
      if (packed.status === 200 || packed.status === 304) {
        return withSecurityHeaders(packed, [
          ...pageHeaders,
          ["Content-Type", "text/html; charset=utf-8"],
          ["Content-Encoding", "br"],
        ]);
      }
    }

    // `/join` and `/pair` use the corresponding pages generated alongside `index.html`.
    // Neither sign-in reply belongs in a request for a static file.
    const assetResp = await env.ASSETS.fetch(new Request(url.origin + at, request));
    // An installed app may still open this address while no build is available.
    if (at === DOWNLOAD && assetResp.status === 404) {
      return withSecurityHeaders(Response.redirect(url.origin + "/", 302), [["Cache-Control", "no-store"]]);
    }
    if (assetResp.status >= 400) return withSecurityHeaders(assetResp, [["Cache-Control", "no-store"]]);
    const isHtml =
      at === "/" ||
      at === "/join" || at === "/pair" ||
      pathname.endsWith(".html") ||
      (assetResp.headers.get("content-type") || "").toLowerCase().includes("text/html");
    // `no-transform`: Cloudflare puts its analytics script into the pages of a zone otherwise. The policy above keeps it
    // from running, but the page is to have nothing in it that was not built.
    return withSecurityHeaders(
      assetResp,
      at === SIGNED_IN ? SIGNED_IN_HEADERS : at === DOWNLOAD ? DOWNLOAD_HEADERS : isHtml ? pageHeaders : undefined,
    );
  },
};
