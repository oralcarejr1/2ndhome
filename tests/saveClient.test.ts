import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleProject } from '../src/catalog/seed';
import { sameSyncContent } from '../src/store/merge';
import { srvPut } from '../src/store/server';

afterEach(() => vi.unstubAllGlobals());

describe('server save feedback', () => {
  it('reports HTTP failures without treating them as concurrency conflicts', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 500 })));
    expect(await srvPut(sampleProject(), 'revision')).toEqual({
      ok: false, conflict: false, status: 500, error: '서버 저장 요청 실패 (HTTP 500)',
    });
  });

  it('retains network errors for the editor instead of silently swallowing them', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    expect(await srvPut(sampleProject(), 'revision')).toEqual({
      ok: false, conflict: false, status: 0, error: 'Failed to fetch',
    });
  });

  it('keeps optimistic concurrency and authenticated save requests intact', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ etag: 'next' })));
    vi.stubGlobal('fetch', fetch);
    const project = sampleProject();
    expect(await srvPut(project, 'revision')).toEqual({ ok: true, etag: 'next' });
    expect(fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      method: 'PUT', credentials: 'same-origin', body: JSON.stringify(project),
      headers: expect.objectContaining({ 'x-2ndhome': '1', 'x-base-etag': 'revision' }),
    }));
    fetch.mockResolvedValueOnce(new Response('{}', { status: 409 }));
    expect(await srvPut(project, 'revision')).toEqual({ ok: false, conflict: true });
  });

  it('sends x-index-skip only for existing projects when skipIndex is enabled', async () => {
    const fetch = vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ etag: 'next' }))));
    vi.stubGlobal('fetch', fetch);
    const project = sampleProject();

    await srvPut(project, 'revision', { skipIndex: true });
    expect(fetch.mock.calls[0][1].headers).toMatchObject({ 'x-base-etag': 'revision', 'x-index-skip': '1' });

    await srvPut(project, 'none', { skipIndex: true });
    expect(fetch.mock.calls[1][1].headers['x-index-skip']).toBeUndefined();
  });

  it('ignores view-only and thumbnail fields when checking whether a server PUT is needed', () => {
    const a = sampleProject();
    const b = JSON.parse(JSON.stringify(a));
    b.updatedAt += 5000;
    b.activeVersionId = 'other-version';
    b.activeProfileId = 'other-profile';
    b.versions[0].thumb = 'data:image/jpeg;base64,abc';
    b.versions[0].updatedAt += 5000;
    expect(sameSyncContent(a, b)).toBe(true);

    b.versions[0].notes = '실제 수정';
    expect(sameSyncContent(a, b)).toBe(false);
  });
});
