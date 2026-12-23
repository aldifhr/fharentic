import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * SSRF guard for custom provider base URLs (H1).
 *
 * A custom provider URL is user-configured, but the server must not become a
 * confused deputy: by default only public http(s) endpoints are allowed.
 * Loopback / private / link-local / metadata / reserved addresses, local
 * hostnames, and hostnames that resolve to any such address are rejected.
 * A deliberately local provider (e.g. Ollama on 127.0.0.1) needs the
 * explicit opt-in FHARENTIC_ALLOW_PRIVATE_PROVIDER_URLS=1.
 *
 * Known limit: DNS is resolved and checked before fetch, but fetch resolves
 * again — a TOCTOU / DNS-rebinding window remains between the check and the
 * connection. Pinning the validated IP would need a custom dispatcher;
 * the check still stops stored-URL and plain-rebinding-to-private attacks
 * that do not race the resolver.
 */

const ALLOW_PRIVATE_ENV = "FHARENTIC_ALLOW_PRIVATE_PROVIDER_URLS";

export class ProviderUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderUrlError";
  }
}

const allowPrivate = () => process.env[ALLOW_PRIVATE_ENV] === "1";

const ipv4Parts = (ip: string): number[] | null => {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? nums : null;
};

/** True for loopback/private/link-local/CGNAT/documentation/reserved IPv4. */
const isPrivateIpv4 = (ip: string): boolean => {
  const p = ipv4Parts(ip);
  if (!p) return true;
  const [a, b, c] = p as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
  if (a === 169 && b === 254) return true; // link-local incl. cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 special
  if (a === 192 && b === 168) return true;
  // Documentation/benchmarking ranges (192.0.2/24, 198.18/15, ...) are not
  // blocked: they are not LAN services, and fake-IP DNS resolvers hand out
  // 198.18/15 addresses for ordinary public hostnames.
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
};

const expandIpv6 = (ip: string): number[] | null => {
  let addr = ip.toLowerCase();
  // Embedded IPv4 tail, e.g. ::ffff:127.0.0.1
  const v4 = addr.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const parts = ipv4Parts(v4[1] as string);
    if (!parts) return null;
    const hi = ((parts[0] as number) << 8) | (parts[1] as number);
    const lo = ((parts[2] as number) << 8) | (parts[3] as number);
    addr = `${addr.slice(0, addr.length - (v4[1] as string).length)}${hi.toString(16)}:${lo.toString(16)}`;
  }
  const halves = addr.split("::");
  if (halves.length > 2) return null;
  const parse = (s: string) =>
    s === "" ? [] : s.split(":").map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  const head = parse(halves[0] as string);
  const tail = halves.length === 2 ? parse(halves[1] as string) : [];
  if ([...head, ...tail].some((g) => Number.isNaN(g))) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const missing = 8 - head.length - tail.length;
  if (missing < 1) return null;
  return [...head, ...Array.from({ length: missing }, () => 0), ...tail];
};

/** True unless the address is ordinary global-unicast IPv6. */
const isPrivateIpv6 = (ip: string): boolean => {
  const g = expandIpv6(ip);
  if (!g) return true;
  const [a, b] = g as [number, number, ...number[]];
  // IPv4-mapped / compatible: judge by the embedded IPv4 address.
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) {
    return isPrivateIpv4(
      `${(g[6] as number) >> 8}.${(g[6] as number) & 0xff}.${(g[7] as number) >> 8}.${(g[7] as number) & 0xff}`,
    );
  }
  if ((a & 0xe000) !== 0x2000) return true; // only 2000::/3 is global unicast
  if (a === 0x2001 && b === 0x0db8) return true; // documentation
  if (a === 0x2001 && b === 0x0000) return true; // Teredo (embeds IPv4)
  if (a === 0x2001 && b === 0x0002) return true; // benchmarking
  if (a === 0x2001 && (b & 0xfff0) === 0x0010) return true; // ORCHID (deprecated)
  if (a === 0x2001 && (b & 0xfff0) === 0x0020) return true; // ORCHIDv2
  if (a === 0x2002) {
    // 6to4 embeds an IPv4 address in the next 32 bits.
    return isPrivateIpv4(
      `${b >> 8}.${b & 0xff}.${(g[2] as number) >> 8}.${(g[2] as number) & 0xff}`,
    );
  }
  if (a === 0x3fff && (b & 0xf000) === 0) return true; // documentation 3fff::/20
  if (a === 0x5f00) return true; // SRv6 SIDs, not a provider endpoint
  return false;
};

export const isPrivateIp = (ip: string): boolean => {
  const kind = isIP(ip);
  if (kind === 4) return isPrivateIpv4(ip);
  if (kind === 6) return isPrivateIpv6(ip);
  return true;
};

const LOCAL_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa", ".lan", ".intranet"];

const isLocalHostname = (hostname: string): boolean => {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || host === "metadata.google.internal") return true;
  if (!host.includes(".")) return true; // single-label: intranet/metadata names
  return LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix));
};

const privateMessage =
  "provider baseUrl must be a public http(s) URL; for a local provider restart the server with FHARENTIC_ALLOW_PRIVATE_PROVIDER_URLS=1";

/**
 * Synchronous validation: scheme, credentials, literal IP and hostname form.
 * Returns the parsed URL. Throws ProviderUrlError with a user-safe message.
 */
export const validateProviderBaseUrl = (raw: string): URL => {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ProviderUrlError("provider baseUrl must be a valid http(s) URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new ProviderUrlError("provider baseUrl must use http or https");
  if (url.username || url.password)
    throw new ProviderUrlError("provider baseUrl must not contain credentials");
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (!hostname) throw new ProviderUrlError("provider baseUrl must be a valid http(s) URL");
  if (!allowPrivate()) {
    if (isIP(hostname)) {
      if (isPrivateIp(hostname)) throw new ProviderUrlError(privateMessage);
    } else if (isLocalHostname(hostname)) {
      throw new ProviderUrlError(privateMessage);
    }
  }
  return url;
};

/**
 * Full check before any fetch (and best-effort at create/update): sync rules
 * plus DNS — every resolved address must be public. In "best-effort" mode a
 * DNS failure does not block saving (offline laptop); the fetch-time
 * "strict" check still gates the actual connection.
 */
export const assertProviderUrlAllowed = async (
  raw: string,
  mode: "strict" | "best-effort" = "strict",
): Promise<URL> => {
  const url = validateProviderBaseUrl(raw);
  if (allowPrivate()) return url;
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(hostname)) return url;
  let addresses: { address: string }[];
  try {
    addresses = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    if (mode === "strict") throw new ProviderUrlError("provider endpoint could not be resolved");
    return url;
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateIp(a.address)))
    throw new ProviderUrlError(privateMessage);
  return url;
};

const MAX_REDIRECTS = 3;

/**
 * fetch() with the SSRF guard re-applied to the initial URL and to every
 * redirect target (manual redirects). Authorization is stripped when a
 * redirect crosses origins, so the API key never follows to another host.
 */
export const fetchProvider = async (rawUrl: string, init: RequestInit): Promise<Response> => {
  let url = await assertProviderUrlAllowed(rawUrl, "strict");
  let method = (init.method ?? "GET").toUpperCase();
  let body = init.body;
  const headers = new Headers(init.headers);
  for (let hop = 0; ; hop++) {
    const res = await fetch(url, {
      ...init,
      method,
      body: method === "GET" || method === "HEAD" ? undefined : body,
      headers,
      redirect: "manual",
    });
    if (![301, 302, 303, 307, 308].includes(res.status)) return res;
    const location = res.headers.get("location");
    await res.body?.cancel().catch(() => undefined);
    if (!location || hop >= MAX_REDIRECTS)
      throw new ProviderUrlError("provider endpoint redirected too many times");
    const next = new URL(location, url);
    // Re-validate (scheme + private/DNS) before following anywhere.
    await assertProviderUrlAllowed(next.toString(), "strict");
    if (next.origin !== url.origin) headers.delete("authorization");
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
      method = "GET";
      body = undefined;
      headers.delete("content-type");
    }
    url = next;
  }
};

/** Read a provider response body with a hard size cap. */
export const readTextCapped = async (res: Response, maxBytes = 1_000_000): Promise<string> => {
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > maxBytes) throw new Error("provider response too large");
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error("provider response too large");
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
};
