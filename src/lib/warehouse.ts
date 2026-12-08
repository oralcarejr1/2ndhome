/** SketchUp 3D Warehouse helpers: we only open its search page — models are downloaded by the user and uploaded here. */

const PLACEHOLDER_BRANDS = new Set(['', '직접 입력', '기본형']);

/** Search words for a product: brand + name, without bracketed sale/option notes. */
export function warehouseQuery(p: { name: string; brand?: string }): string {
  const name = p.name
    .replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const brand = (p.brand ?? '').trim();
  const words = PLACEHOLDER_BRANDS.has(brand) || name.toLowerCase().includes(brand.toLowerCase()) ? name : `${brand} ${name}`;
  return words.trim();
}

export function warehouseSearchUrl(p: { name: string; brand?: string }): string {
  const q = warehouseQuery(p);
  if (!q) return 'https://3dwarehouse.sketchup.com/';
  return `https://3dwarehouse.sketchup.com/search/?q=${encodeURIComponent(q)}&searchTab=model`;
}

/** Only http(s) links are kept as a model's source link. */
export function cleanSourceUrl(s: string): string | undefined {
  const t = s.trim();
  if (!t) return undefined;
  try {
    const u = new URL(t);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}
