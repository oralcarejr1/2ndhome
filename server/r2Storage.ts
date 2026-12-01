// S3-compatible storage backend for Cloudflare R2 (zero external dependencies).
// Uses standard Web Crypto (AWS Signature Version 4) + fetch so it runs cleanly in Node and Edge runtimes.
import { Conflict, type FileStat, type Storage } from './store.js';

export interface R2Config {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
}

type Env = Record<string, string | undefined>;
const defaultEnv = (): Env => (typeof process !== 'undefined' && process.env ? (process.env as Env) : {});

const enc = new TextEncoder();
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

function normalizeEndpoint(raw: string, bucket: string): string {
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  const u = new URL(withScheme);
  let p = u.pathname.replace(/\/+$/, '');
  if (p === `/${bucket}`) p = '';
  return `${u.origin}${p}`;
}

/** Read Cloudflare R2 credentials from env. Accepts either R2_ENDPOINT or R2_ACCOUNT_ID. */
export function r2ConfigFrom(e: Env = defaultEnv()): R2Config | null {
  const bucket = e.R2_BUCKET?.trim();
  const accessKeyId = e.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = e.R2_SECRET_ACCESS_KEY?.trim();
  const rawEndpoint = e.R2_ENDPOINT?.trim() || (e.R2_ACCOUNT_ID?.trim() ? `https://${e.R2_ACCOUNT_ID.trim()}.r2.cloudflarestorage.com` : '');
  if (!bucket || !accessKeyId || !secretAccessKey || !rawEndpoint) return null;
  try {
    const endpoint = normalizeEndpoint(rawEndpoint, bucket);
    return { endpoint, bucket, accessKeyId, secretAccessKey, region: e.R2_REGION?.trim() || 'auto' };
  } catch {
    return null;
  }
}

export function r2Configured(e: Env = defaultEnv()): boolean {
  return !!r2ConfigFrom(e);
}

// ------------------------------------------------------------------ AWS Signature Version 4
function hex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? enc.encode(data) : new Uint8Array(data);
  if (bytes.byteLength === 0) return EMPTY_SHA256;
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

async function hmacRaw(key: Uint8Array | string, msg: string): Promise<Uint8Array> {
  const k = typeof key === 'string' ? enc.encode(key) : new Uint8Array(key);
  const ck = await crypto.subtle.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', ck, enc.encode(msg)));
}

function rfc3986(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function canonicalPath(pathname: string): string {
  if (!pathname || pathname === '/') return '/';
  return pathname
    .split('/')
    .map((seg) => rfc3986(decodeURIComponent(seg)))
    .join('/');
}

function canonicalQuery(searchParams: URLSearchParams): string {
  const pairs: [string, string][] = [];
  searchParams.forEach((v, k) => pairs.push([rfc3986(k), rfc3986(v)]));
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return pairs.map(([k, v]) => `${k}=${v}`).join('&');
}

export interface SignInput {
  method: string;
  url: URL;
  headers?: Record<string, string>;
  body?: Uint8Array;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service?: string;
  now?: Date;
}

export async function signS3Request(input: SignInput): Promise<Headers> {
  const service = input.service ?? 's3';
  const amzDate = (input.now ?? new Date()).toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = input.body?.byteLength ? await sha256Hex(input.body) : EMPTY_SHA256;

  const lower = new Map<string, string>();
  lower.set('host', input.url.host);
  lower.set('x-amz-content-sha256', payloadHash);
  lower.set('x-amz-date', amzDate);
  if (input.headers) {
    for (const [k, v] of Object.entries(input.headers)) {
      const lk = k.toLowerCase().trim();
      if (lk === 'authorization' || lk === 'host') continue;
      lower.set(lk, v.trim().replace(/\s+/g, ' '));
    }
  }

  const keys = [...lower.keys()].sort();
  const canonicalHeaders = keys.map((k) => `${k}:${lower.get(k)}\n`).join('');
  const signedHeaders = keys.join(';');
  const canonicalRequest = [input.method.toUpperCase(), canonicalPath(input.url.pathname), canonicalQuery(input.url.searchParams), canonicalHeaders, signedHeaders, payloadHash].join('\n');

  const scope = `${dateStamp}/${input.region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256Hex(canonicalRequest)].join('\n');

  const kDate = await hmacRaw(`AWS4${input.secretAccessKey}`, dateStamp);
  const kRegion = await hmacRaw(kDate, input.region);
  const kService = await hmacRaw(kRegion, service);
  const kSigning = await hmacRaw(kService, 'aws4_request');
  const signature = hex(await hmacRaw(kSigning, stringToSign));

  const out = new Headers();
  for (const k of keys) {
    if (k === 'host') continue; // fetch sets Host from the request URL
    out.set(k, lower.get(k)!);
  }
  out.set('authorization', `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope},SignedHeaders=${signedHeaders},Signature=${signature}`);
  return out;
}

// ------------------------------------------------------------------ S3 ListObjectsV2 XML parser
function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|quot|apos|lt|gt|amp);/gi, (m, code: string) => {
    const lc = code.toLowerCase();
    if (lc === 'quot') return '"';
    if (lc === 'apos') return "'";
    if (lc === 'lt') return '<';
    if (lc === 'gt') return '>';
    if (lc === 'amp') return '&';
    if (lc.startsWith('#x')) return String.fromCodePoint(parseInt(lc.slice(2), 16));
    if (lc.startsWith('#')) return String.fromCodePoint(parseInt(lc.slice(1), 10));
    return m;
  });
}

function tag(xml: string, name: string): string | undefined {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? unescapeXml(m[1]) : undefined;
}

export function parseListXml(xml: string): { items: FileStat[]; truncated: boolean; nextToken?: string } {
  const items: FileStat[] = [];
  const re = /<Contents>([\s\S]*?)<\/Contents>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const block = m[1];
    const path = tag(block, 'Key');
    if (!path) continue;
    const etag = tag(block, 'ETag') ?? '';
    const size = Number(tag(block, 'Size') ?? '0') || 0;
    const lm = tag(block, 'LastModified');
    const at = lm ? Date.parse(lm) || 0 : 0;
    items.push({ path, etag, size, at });
  }
  const truncated = tag(xml, 'IsTruncated')?.toLowerCase() === 'true';
  const nextToken = tag(xml, 'NextContinuationToken');
  return { items, truncated, nextToken };
}

// ------------------------------------------------------------------ R2 Storage implementation
async function errorSnippet(res: Response): Promise<string> {
  try {
    const t = (await res.text()).replace(/\s+/g, ' ').trim();
    const code = /<Code>([^<]+)<\/Code>/.exec(t)?.[1];
    const msg = /<Message>([^<]+)<\/Message>/.exec(t)?.[1];
    if (code && msg) return `${code}: ${msg}`;
    if (code) return code;
    return t.slice(0, 160);
  } catch {
    return '';
  }
}

export function r2Storage(cfg: R2Config, fetchFn: typeof fetch = fetch): Storage {
  const bucketSeg = rfc3986(cfg.bucket);
  const objectUrl = (path: string) =>
    new URL(
      `${cfg.endpoint}/${bucketSeg}/${path
        .replace(/^\/+/, '')
        .split('/')
        .map(rfc3986)
        .join('/')}`,
    );

  const send = async (method: string, url: URL, headers?: Record<string, string>, body?: Uint8Array) => {
    const signed = await signS3Request({
      method,
      url,
      headers,
      body,
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
      region: cfg.region,
    });
    return fetchFn(url.toString(), { method, headers: signed, body: body ? new Uint8Array(body) : undefined });
  };

  return {
    async read(path) {
      const r = await send('GET', objectUrl(path));
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`R2 read failed (${r.status}) ${await errorSnippet(r)}`.trim());
      const body = new Uint8Array(await r.arrayBuffer());
      return { body, type: r.headers.get('content-type') || 'application/octet-stream', etag: r.headers.get('etag') || '' };
    },
    async stat(path) {
      const r = await send('HEAD', objectUrl(path));
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`R2 stat failed (${r.status})`);
      return {
        path,
        etag: r.headers.get('etag') || '',
        size: Number(r.headers.get('content-length') || '0') || 0,
        at: Date.parse(r.headers.get('last-modified') || '') || 0,
      };
    },
    async write(path, body, type, ifMatch, cacheMaxAge) {
      const headers: Record<string, string> = {
        'content-type': type,
        'cache-control': `private, max-age=${cacheMaxAge ?? 60}`,
      };
      if (ifMatch) headers['if-match'] = ifMatch;
      const r = await send('PUT', objectUrl(path), headers, body);
      if (r.status === 412 || (ifMatch && r.status === 404)) throw new Conflict();
      if (!r.ok) throw new Error(`R2 write failed (${r.status}) ${await errorSnippet(r)}`.trim());
      return { etag: r.headers.get('etag') || '' };
    },
    async remove(path) {
      const r = await send('DELETE', objectUrl(path));
      if (r.status === 404 || r.ok) return;
      throw new Error(`R2 delete failed (${r.status}) ${await errorSnippet(r)}`.trim());
    },
    async listPrefix(prefix) {
      const out: FileStat[] = [];
      let token: string | undefined;
      do {
        const u = new URL(`${cfg.endpoint}/${bucketSeg}`);
        u.searchParams.set('list-type', '2');
        u.searchParams.set('max-keys', '1000');
        if (prefix) u.searchParams.set('prefix', prefix);
        if (token) u.searchParams.set('continuation-token', token);
        const r = await send('GET', u);
        if (!r.ok) throw new Error(`R2 list failed (${r.status}) ${await errorSnippet(r)}`.trim());
        const parsed = parseListXml(await r.text());
        out.push(...parsed.items);
        token = parsed.truncated ? parsed.nextToken : undefined;
      } while (token);
      return out;
    },
  };
}
