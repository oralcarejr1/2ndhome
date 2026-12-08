import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';

/** Model file types that can be the main model inside a ZIP/KMZ archive, in preference order. */
const PRIMARY_EXT = ['glb', 'gltf', 'dae', 'fbx', 'obj', 'stl'] as const;
export type ArchivedModelFormat = (typeof PRIMARY_EXT)[number];

export interface ModelArchive {
  /** path of the main model file inside the archive */
  main: string;
  format: ArchivedModelFormat;
  files: Record<string, Uint8Array>;
}

const extOf = (p: string) => p.toLowerCase().split('.').pop() ?? '';
const isJunk = (p: string) => p.startsWith('__MACOSX/') || p.split('/').some((s) => s.startsWith('._')) || p.endsWith('/');

/** Unzip a ZIP/KMZ and choose the main model file (3D Warehouse COLLADA ZIP, SketchUp KMZ, zipped GLTF/OBJ/FBX…). */
export function openModelArchive(buf: ArrayBuffer | Uint8Array): ModelArchive {
  const files = unzipSync(buf instanceof Uint8Array ? buf : new Uint8Array(buf));
  const paths = Object.keys(files).filter((p) => !isJunk(p));
  for (const ext of PRIMARY_EXT) {
    // shallowest file of the preferred type (KMZ: models/x.dae; ZIP: x.dae next to its texture folder)
    const hit = paths.filter((p) => extOf(p) === ext).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))[0];
    if (hit) return { main: hit, format: ext, files };
  }
  throw new Error('압축 파일 안에 3D 모델(DAE·GLB·GLTF·OBJ·FBX·STL)이 없어요');
}

const normalize = (p: string) => {
  let s = p;
  try {
    s = decodeURIComponent(s);
  } catch {
    /* keep as-is */
  }
  return s.replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '');
};

/** Resolve a texture/buffer reference from the main model to a file in the archive (relative path, then file name). */
export function findArchiveFile(arch: ModelArchive, ref: string): Uint8Array | undefined {
  if (/^(blob|data):/i.test(ref)) return undefined;
  const want = normalize(ref.replace(/^[a-z]+:\/\/[^/]*\//i, ''));
  const dir = arch.main.includes('/') ? arch.main.slice(0, arch.main.lastIndexOf('/') + 1) : '';
  const lower = (s: string) => s.toLowerCase();
  const paths = Object.keys(arch.files);
  const exact = paths.find((p) => lower(p) === lower(dir + want)) ?? paths.find((p) => lower(p) === lower(want));
  if (exact) return arch.files[exact];
  const tail = paths.find((p) => lower(p).endsWith('/' + lower(want)));
  if (tail) return arch.files[tail];
  const base = lower(want.split('/').pop() ?? '');
  const byName = base ? paths.find((p) => lower(p.split('/').pop() ?? '') === base) : undefined;
  return byName ? arch.files[byName] : undefined;
}
