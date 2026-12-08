import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { findArchiveFile, openModelArchive } from '../src/lib/modelArchive';
import { cleanSourceUrl, warehouseQuery, warehouseSearchUrl } from '../src/lib/warehouse';

describe('model archives (3D Warehouse COLLADA ZIP / KMZ)', () => {
  it('picks the model file and resolves its textures', () => {
    const zip = zipSync({
      '__MACOSX/._chair.dae': strToU8('junk'),
      'chair.dae': strToU8('<COLLADA/>'),
      'chair/texture 1.jpg': strToU8('jpg'),
      'chair/Wood.PNG': strToU8('png'),
    });
    const arch = openModelArchive(zip);
    expect(arch.main).toBe('chair.dae');
    expect(arch.format).toBe('dae');
    expect(findArchiveFile(arch, 'chair/texture%201.jpg')).toBeDefined();
    expect(findArchiveFile(arch, './chair/wood.png')).toBeDefined();
    expect(findArchiveFile(arch, 'C:\\Users\\x\\Wood.png')).toBeDefined();
    expect(findArchiveFile(arch, 'missing.png')).toBeUndefined();
  });

  it('reads a SketchUp KMZ (doc.kml + models/*.dae)', () => {
    const kmz = zipSync({ 'doc.kml': strToU8('<kml/>'), 'models/untitled.dae': strToU8('<COLLADA/>'), 'models/untitled/tex.jpg': strToU8('x') });
    const arch = openModelArchive(kmz);
    expect(arch.main).toBe('models/untitled.dae');
    expect(findArchiveFile(arch, 'untitled/tex.jpg')).toBeDefined();
  });

  it('prefers GLB over other formats and rejects archives without a model', () => {
    expect(openModelArchive(zipSync({ 'a/x.obj': strToU8('o'), 'b.glb': strToU8('g') })).main).toBe('b.glb');
    expect(() => openModelArchive(zipSync({ 'readme.txt': strToU8('hi') }))).toThrow(/3D 모델/);
  });
});

describe('3D Warehouse search', () => {
  it('builds a search query from brand and name', () => {
    expect(warehouseQuery({ name: '포엥 암체어 [무료배송]', brand: 'IKEA' })).toBe('IKEA 포엥 암체어');
    expect(warehouseQuery({ name: 'IKEA POÄNG', brand: 'ikea' })).toBe('IKEA POÄNG');
    expect(warehouseQuery({ name: '수납장', brand: '직접 입력' })).toBe('수납장');
    expect(warehouseSearchUrl({ name: '  ' })).toBe('https://3dwarehouse.sketchup.com/');
    expect(warehouseSearchUrl({ name: 'Eames Lounge', brand: 'Vitra' })).toBe(
      'https://3dwarehouse.sketchup.com/search/?q=Vitra%20Eames%20Lounge&searchTab=model',
    );
  });

  it('keeps only http(s) source links', () => {
    expect(cleanSourceUrl(' https://3dwarehouse.sketchup.com/model/abc ')).toBe('https://3dwarehouse.sketchup.com/model/abc');
    expect(cleanSourceUrl('javascript:alert(1)')).toBeUndefined();
    expect(cleanSourceUrl('not a url')).toBeUndefined();
    expect(cleanSourceUrl('')).toBeUndefined();
  });
});
