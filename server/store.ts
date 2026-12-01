// Server-side storage. Production: private Cloudflare R2 (preferred when R2_* env vars are set)
// or private Vercel Blob (fallback). Local dev/tests swap in another implementation with setStorage().
import { BlobNotFoundError, BlobPreconditionFailedError, del, get, head, list, put } from '@vercel/blob';
import { r2ConfigFrom, r2Configured, r2Storage } from './r2Storage.js';

export interface StoredFile {
  body: Uint8Array;
  type: string;
  etag: string;
}
export interface FileStat {
  path: string;
  etag: string;
  size: number;
  at: number;
}
export interface Storage {
  read(path: string, fresh?: boolean): Promise<StoredFile | null>;
  stat(path: string): Promise<FileStat | null>;
  /** ifMatch: undefined = unconditional, string = only if the current etag equals it. */
  write(path: string, body: Uint8Array, type: string, ifMatch?: string, cacheMaxAge?: number): Promise<{ etag: string }>;
  remove(path: string): Promise<void>;
  listPrefix(prefix: string): Promise<FileStat[]>;
}

export class Conflict extends Error {
  constructor() {
    super('precondition failed');
  }
}
export class NotConfigured extends Error {
  constructor() {
    super('storage not configured');
  }
}

// Two ways a Vercel project can be connected to its Blob store:
//  - BLOB_READ_WRITE_TOKEN (older stores), or
//  - BLOB_STORE_ID + a short-lived OIDC token that Vercel attaches to every function request as the
//    `x-vercel-oidc-token` header (newer stores). We pass that header's token to the SDK explicitly.
const blobConfigured = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);

export interface BlobCreds {
  oidcToken?: string;
  storeId?: string;
}
export function credsFrom(req?: Request): BlobCreds {
  const oidcToken = req?.headers.get('x-vercel-oidc-token')?.trim();
  const storeId = process.env.BLOB_STORE_ID?.trim();
  return oidcToken && storeId ? { oidcToken, storeId } : {};
}

const blobStorage = (c: BlobCreds): Storage => ({
  async read(path, fresh = true) {
    const r = await get(path, { access: 'private', useCache: !fresh, ...c });
    if (!r || r.statusCode !== 200) return null;
    const body = new Uint8Array(await new Response(r.stream).arrayBuffer());
    return { body, type: r.blob.contentType, etag: r.blob.etag };
  },
  async stat(path) {
    try {
      const h = await head(path, c);
      return { path: h.pathname, etag: h.etag, size: h.size, at: new Date(h.uploadedAt).getTime() };
    } catch (e) {
      if (e instanceof BlobNotFoundError) return null;
      throw e;
    }
  },
  async write(path, body, type, ifMatch, cacheMaxAge) {
    try {
      const r = await put(path, new Blob([body], { type }), {
        access: 'private',
        contentType: type,
        addRandomSuffix: false,
        allowOverwrite: true,
        cacheControlMaxAge: cacheMaxAge ?? 60,
        ...(ifMatch ? { ifMatch } : {}),
        ...c,
      });
      return { etag: r.etag };
    } catch (e) {
      if (e instanceof BlobPreconditionFailedError) throw new Conflict();
      throw e;
    }
  },
  async remove(path) {
    await del(path, c);
  },
  async listPrefix(prefix) {
    const out: FileStat[] = [];
    let cursor: string | undefined;
    do {
      const r = await list({ prefix, cursor, limit: 1000, ...c });
      for (const b of r.blobs) out.push({ path: b.pathname, etag: b.etag, size: b.size, at: new Date(b.uploadedAt).getTime() });
      cursor = r.hasMore ? r.cursor : undefined;
    } while (cursor);
    return out;
  },
});

export type StorageBackend = 'override' | 'r2' | 'blob' | 'none';

let override: Storage | null = null;
let r2MigrationChecked = false;
let r2MigrationPromise: Promise<void> | null = null;

export function setStorage(s: Storage | null) {
  override = s;
  r2MigrationChecked = false;
}
export function storageBackend(): StorageBackend {
  if (override) return 'override';
  if (r2Configured()) return 'r2';
  if (blobConfigured()) return 'blob';
  return 'none';
}
/** Pass the incoming request so its OIDC token (if any) is used when falling back to Vercel Blob. */
export function storage(req?: Request): Storage {
  if (override) return override;
  const r2 = r2ConfigFrom();
  if (r2) return r2Storage(r2);
  if (blobConfigured()) return blobStorage(credsFrom(req));
  throw new NotConfigured();
}
export function storageConfigured() {
  return storageBackend() !== 'none';
}

// ------------------------------------------------------------------ layout of the store
export const ROOT = 'v1';
export const projectPath = (id: string) => `${ROOT}/projects/${id}.json`;
export const INDEX_PATH = `${ROOT}/index.json`;
export const filePath = (id: string) => `${ROOT}/files/${id}`;
export const validId = (id: string | null): id is string => !!id && /^[A-Za-z0-9_-]{1,80}$/.test(id);

export interface IndexEntry {
  id: string;
  name: string;
}

const dec = new TextDecoder();
const enc = new TextEncoder();
const IMMUTABLE_CACHE_SECONDS = 31_536_000;

export async function readIndex(s: Storage): Promise<{ list: IndexEntry[]; etag?: string }> {
  const f = await s.read(INDEX_PATH);
  if (!f) return { list: [] };
  try {
    const d = JSON.parse(dec.decode(f.body));
    return { list: Array.isArray(d?.list) ? d.list : [], etag: f.etag };
  } catch {
    return { list: [], etag: f.etag };
  }
}

/** Read-modify-write of the small name index with optimistic concurrency. */
export async function updateIndex(s: Storage, fn: (list: IndexEntry[]) => IndexEntry[] | null) {
  for (let i = 0; i < 4; i++) {
    const { list, etag } = await readIndex(s);
    const next = fn(list.map((x) => ({ ...x })));
    if (!next) return;
    try {
      await s.write(INDEX_PATH, enc.encode(JSON.stringify({ list: next })), 'application/json', etag);
      return;
    } catch (e) {
      if (!(e instanceof Conflict)) throw e;
    }
  }
}

/** One-time idempotent copy of v1/* from an existing store (Vercel Blob) into an empty target store (R2).
 *  Copies files & projects first and writes v1/index.json last so completion is atomic. */
export async function migrateStorage(from: Storage, to: Storage): Promise<{ copied: number; skipped: boolean }> {
  if (await to.stat(INDEX_PATH)) return { copied: 0, skipped: true };
  const all = await from.listPrefix(`${ROOT}/`);
  if (!all.length) return { copied: 0, skipped: true };
  const indexObj = all.find((f) => f.path === INDEX_PATH);
  const others = all.filter((f) => f.path !== INDEX_PATH);
  let copied = 0;
  const copyOne = async (path: string) => {
    if (await to.stat(path)) return;
    const isFile = path.startsWith(`${ROOT}/files/`);
    const data = await from.read(path, !isFile);
    if (!data) return;
    await to.write(path, data.body, data.type, undefined, isFile ? IMMUTABLE_CACHE_SECONDS : 60);
    copied++;
  };
  for (let i = 0; i < others.length; i += 4) {
    await Promise.all(others.slice(i, i + 4).map((f) => copyOne(f.path)));
  }
  if (indexObj) {
    const data = await from.read(INDEX_PATH, true);
    if (data) {
      await to.write(INDEX_PATH, data.body, data.type, undefined, 60);
      copied++;
    }
  } else {
    const list: IndexEntry[] = [];
    for (const f of others) {
      if (!f.path.startsWith(`${ROOT}/projects/`) || !f.path.endsWith('.json')) continue;
      const pid = f.path.slice(f.path.lastIndexOf('/') + 1, -5);
      const data = await to.read(f.path, true);
      let name = pid;
      if (data) {
        try {
          const p = JSON.parse(dec.decode(data.body)) as { name?: unknown };
          if (typeof p?.name === 'string' && p.name) name = p.name.slice(0, 120);
        } catch {
          /* ignore */
        }
      }
      list.push({ id: pid, name });
    }
    await to.write(INDEX_PATH, enc.encode(JSON.stringify({ list })), 'application/json', undefined, 60);
    copied++;
  }
  return { copied, skipped: false };
}

/** When both R2 and Vercel Blob are configured during a transition, copy existing Blob data into an
 *  empty R2 bucket once automatically. Once v1/index.json exists in R2, Vercel Blob is never touched. */
export async function ensureMigrated(req?: Request): Promise<void> {
  if (override || r2MigrationChecked) return;
  const r2 = r2ConfigFrom();
  if (!r2 || !blobConfigured()) return;
  if (!r2MigrationPromise) {
    r2MigrationPromise = (async () => {
      try {
        const r = await migrateStorage(blobStorage(credsFrom(req)), r2Storage(r2));
        r2MigrationChecked = true;
        if (!r.skipped) console.info(`Migrated ${r.copied} objects from Vercel Blob to Cloudflare R2`);
      } catch (e) {
        // Never block R2 access if the old Blob store is unreachable or suspended.
        console.error('blob->r2 migration skipped', e);
      } finally {
        r2MigrationPromise = null;
      }
    })();
  }
  await r2MigrationPromise;
}
