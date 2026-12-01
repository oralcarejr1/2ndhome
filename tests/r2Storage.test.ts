import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { parseListXml, r2ConfigFrom, r2Storage, signS3Request, type R2Config } from '../server/r2Storage';
import { Conflict, INDEX_PATH, migrateStorage, setStorage, storageBackend, type FileStat, type Storage } from '../server/store';

function memStorage() {
  const m = new Map<string, { body: Uint8Array; type: string; at: number; cacheMaxAge?: number }>();
  const writeOrder: string[] = [];
  const etag = (b: Uint8Array) => '"' + createHash('sha1').update(b).digest('hex') + '"';
  const storage: Storage = {
    async read(p) {
      const f = m.get(p);
      return f ? { body: f.body, type: f.type, etag: etag(f.body) } : null;
    },
    async stat(p) {
      const f = m.get(p);
      return f ? { path: p, etag: etag(f.body), size: f.body.byteLength, at: f.at } : null;
    },
    async write(p, body, type, ifMatch, cacheMaxAge) {
      if (ifMatch && (!m.has(p) || etag(m.get(p)!.body) !== ifMatch)) throw new Conflict();
      writeOrder.push(p);
      m.set(p, { body, type, at: Date.now(), cacheMaxAge });
      return { etag: etag(body) };
    },
    async remove(p) {
      m.delete(p);
    },
    async listPrefix(prefix) {
      const out: FileStat[] = [];
      for (const [p, f] of m) if (p.startsWith(prefix)) out.push({ path: p, etag: etag(f.body), size: f.body.byteLength, at: f.at });
      return out;
    },
  };
  return { storage, map: m, writeOrder };
}

describe('AWS SigV4 signer', () => {
  it('matches the official AWS S3 GET Object signature test vector byte-for-byte', async () => {
    const headers = await signS3Request({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      headers: { Range: 'bytes=0-9' },
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      region: 'us-east-1',
      now: new Date('2013-05-24T00:00:00.000Z'),
    });
    expect(headers.get('x-amz-date')).toBe('20130524T000000Z');
    expect(headers.get('x-amz-content-sha256')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(headers.get('authorization')).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });
});

describe('r2ConfigFrom', () => {
  it('builds endpoint from R2_ACCOUNT_ID and strips accidental bucket suffix from R2_ENDPOINT', () => {
    expect(
      r2ConfigFrom({
        R2_ACCOUNT_ID: 'acc123',
        R2_BUCKET: '2ndhome',
        R2_ACCESS_KEY_ID: 'key',
        R2_SECRET_ACCESS_KEY: 'sec',
      }),
    ).toEqual({
      endpoint: 'https://acc123.r2.cloudflarestorage.com',
      bucket: '2ndhome',
      accessKeyId: 'key',
      secretAccessKey: 'sec',
      region: 'auto',
    });

    expect(
      r2ConfigFrom({
        R2_ENDPOINT: 'https://acc123.r2.cloudflarestorage.com/2ndhome/',
        R2_BUCKET: '2ndhome',
        R2_ACCESS_KEY_ID: 'key',
        R2_SECRET_ACCESS_KEY: 'sec',
      })?.endpoint,
    ).toBe('https://acc123.r2.cloudflarestorage.com');

    expect(
      r2ConfigFrom({
        R2_ENDPOINT: 'acc123.r2.cloudflarestorage.com',
        R2_BUCKET: '2ndhome',
        R2_ACCESS_KEY_ID: 'key',
        R2_SECRET_ACCESS_KEY: 'sec',
      })?.endpoint,
    ).toBe('https://acc123.r2.cloudflarestorage.com');

    expect(r2ConfigFrom({ R2_BUCKET: '2ndhome' })).toBeNull();
  });
});

describe('parseListXml', () => {
  it('parses keys, unescapes XML entities, and reads continuation tokens', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <ListBucketResult>
        <IsTruncated>true</IsTruncated>
        <NextContinuationToken>tok&amp;2</NextContinuationToken>
        <Contents>
          <Key>v1/projects/home1.json</Key>
          <LastModified>2026-11-30T10:00:00.000Z</LastModified>
          <ETag>&quot;abc123&quot;</ETag>
          <Size>420</Size>
        </Contents>
      </ListBucketResult>`;
    const parsed = parseListXml(xml);
    expect(parsed.truncated).toBe(true);
    expect(parsed.nextToken).toBe('tok&2');
    expect(parsed.items).toEqual([
      {
        path: 'v1/projects/home1.json',
        etag: '"abc123"',
        size: 420,
        at: Date.parse('2026-11-30T10:00:00.000Z'),
      },
    ]);
  });
});

describe('r2Storage', () => {
  const cfg: R2Config = {
    endpoint: 'https://acc123.r2.cloudflarestorage.com',
    bucket: '2ndhome',
    accessKeyId: 'key1',
    secretAccessKey: 'secret1',
    region: 'auto',
  };

  it('handles read, stat, conditional write (412 → Conflict), delete, and paginated listPrefix', async () => {
    const mockFetch = vi.fn<typeof fetch>();
    const s = r2Storage(cfg, mockFetch);

    // write with If-Match and custom cacheMaxAge
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 200, headers: { etag: '"e2"' } }));
    const res = await s.write('v1/files/f1', new Uint8Array([1, 2, 3]), 'image/png', '"e1"', 31_536_000);
    expect(res).toEqual({ etag: '"e2"' });
    const [putUrl, putInit] = mockFetch.mock.calls[0];
    expect(putUrl).toBe('https://acc123.r2.cloudflarestorage.com/2ndhome/v1/files/f1');
    expect(putInit?.method).toBe('PUT');
    const putHeaders = putInit?.headers as Headers;
    expect(putHeaders.get('content-type')).toBe('image/png');
    expect(putHeaders.get('cache-control')).toBe('private, max-age=31536000');
    expect(putHeaders.get('if-match')).toBe('"e1"');
    expect(putHeaders.get('authorization')).toMatch(/^AWS4-HMAC-SHA256 Credential=key1\/\d{8}\/auto\/s3\/aws4_request/);

    // 412 PreconditionFailed → Conflict
    mockFetch.mockResolvedValueOnce(new Response('', { status: 412 }));
    await expect(s.write('v1/projects/p1.json', new Uint8Array([1]), 'application/json', '"stale"')).rejects.toBeInstanceOf(Conflict);

    // read 200 & 404
    mockFetch.mockResolvedValueOnce(new Response(new Uint8Array([9, 8]), { status: 200, headers: { 'content-type': 'image/jpeg', etag: '"ej"' } }));
    const got = await s.read('v1/files/f2');
    expect(got).toEqual({ body: new Uint8Array([9, 8]), type: 'image/jpeg', etag: '"ej"' });
    mockFetch.mockResolvedValueOnce(new Response('', { status: 404 }));
    expect(await s.read('v1/files/missing')).toBeNull();

    // stat 200, 404, 403
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 200, headers: { etag: '"e2"', 'content-length': '99', 'last-modified': 'Mon, 30 Nov 2026 00:00:00 GMT' } }));
    expect(await s.stat('v1/index.json')).toEqual({ path: 'v1/index.json', etag: '"e2"', size: 99, at: Date.parse('Mon, 30 Nov 2026 00:00:00 GMT') });
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect(await s.stat('v1/nope')).toBeNull();
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(s.stat('v1/index.json')).rejects.toThrow(/403/);

    // remove 204
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(s.remove('v1/projects/p1.json')).resolves.toBeUndefined();

    // paginated listPrefix
    mockFetch.mockResolvedValueOnce(
      new Response(
        `<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>p2</NextContinuationToken><Contents><Key>v1/projects/a.json</Key><ETag>&quot;ea&quot;</ETag><Size>10</Size><LastModified>2026-11-30T00:00:00Z</LastModified></Contents></ListBucketResult>`,
        { status: 200 },
      ),
    );
    mockFetch.mockResolvedValueOnce(
      new Response(
        `<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>v1/projects/b.json</Key><ETag>&quot;eb&quot;</ETag><Size>20</Size><LastModified>2026-11-30T01:00:00Z</LastModified></Contents></ListBucketResult>`,
        { status: 200 },
      ),
    );
    const items = await s.listPrefix('v1/projects/');
    expect(items.map((x) => x.path)).toEqual(['v1/projects/a.json', 'v1/projects/b.json']);
  });
});

describe('migrateStorage & backend priority', () => {
  it('copies files and projects first, writes v1/index.json last, and skips once initialized', async () => {
    const enc = new TextEncoder();
    const from = memStorage();
    const to = memStorage();

    await from.storage.write('v1/files/img1', new Uint8Array([1, 2, 3]), 'image/jpeg');
    await from.storage.write('v1/projects/p1.json', enc.encode(JSON.stringify({ id: 'p1', name: '집', versions: [] })), 'application/json');
    await from.storage.write(INDEX_PATH, enc.encode(JSON.stringify({ list: [{ id: 'p1', name: '집' }] })), 'application/json');

    const first = await migrateStorage(from.storage, to.storage);
    expect(first).toEqual({ copied: 3, skipped: false });
    expect(to.writeOrder[to.writeOrder.length - 1]).toBe(INDEX_PATH);
    expect(to.map.get('v1/files/img1')?.cacheMaxAge).toBe(31_536_000);
    expect((await to.storage.read('v1/projects/p1.json'))?.type).toBe('application/json');

    // Second run is a no-op because v1/index.json already exists in target
    const fromListSpy = vi.spyOn(from.storage, 'listPrefix');
    const second = await migrateStorage(from.storage, to.storage);
    expect(second).toEqual({ copied: 0, skipped: true });
    expect(fromListSpy).not.toHaveBeenCalled();
  });

  it('prefers Cloudflare R2 over Vercel Blob when both are configured', () => {
    const saved = {
      R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
      R2_BUCKET: process.env.R2_BUCKET,
      R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
      R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
      BLOB_STORE_ID: process.env.BLOB_STORE_ID,
    };
    setStorage(null);
    try {
      process.env.BLOB_STORE_ID = 'store_1';
      delete process.env.R2_BUCKET;
      expect(storageBackend()).toBe('blob');

      process.env.R2_ACCOUNT_ID = 'acc123';
      process.env.R2_BUCKET = '2ndhome';
      process.env.R2_ACCESS_KEY_ID = 'k';
      process.env.R2_SECRET_ACCESS_KEY = 's';
      expect(storageBackend()).toBe('r2');
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
