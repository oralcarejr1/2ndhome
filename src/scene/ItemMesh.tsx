import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useThree } from '@react-three/fiber';
import { prefersReducedMotion } from '../lib/preferences';
import * as THREE from 'three';
import { getMaterial } from '../lib/materials';
import { fitModel, loadRaw } from '../lib/modelLoader';
import { buildProcedural, disposeObject, itemDims, resolveMats } from '../models';
import { blobUrl } from '../store/persistence';
import type { PlacedItem, Product, RefItem } from '../types';

export function useImageUrl(ref: RefItem | undefined) {
  const [url, setUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    if (!ref) return setUrl(undefined);
    if (ref.blobId) void blobUrl(ref.blobId).then((u) => alive && setUrl(u));
    else setUrl(ref.url);
    return () => {
      alive = false;
    };
  }, [ref?.blobId, ref?.url]);
  return url;
}

/** Only fade private material copies. Procedural models and loaded assets share their originals. */
function ModelObject({ obj, ghost }: { obj: THREE.Object3D; ghost?: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  const start = useRef(0);
  useLayoutEffect(() => {
    const now = performance.now();
    start.current ||= now;
    if (!ghost && (prefersReducedMotion() || now - start.current >= 150)) return;
    const originals = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    const copies = new Map<THREE.Material, THREE.Material>();
    const copy = (original: THREE.Material) => {
      let mat = copies.get(original);
      if (!mat) {
        mat = original.clone();
        mat.transparent = true;
        mat.depthWrite = false;
        mat.opacity = ghost ? original.opacity * 0.46 : 0;
        copies.set(original, mat);
      }
      return mat;
    };
    obj.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      originals.set(node, node.material);
      node.material = Array.isArray(node.material) ? node.material.map(copy) : copy(node.material);
    });
    let frame = 0;
    const restore = () => {
      cancelAnimationFrame(frame);
      originals.forEach((original, mesh) => { mesh.material = original; });
      copies.forEach((m) => m.dispose());
      originals.clear();
      copies.clear();
      invalidate();
    };
    function fade(time: number) {
      const t = Math.max(0, (time - start.current) / 150);
      if (t >= 1) return restore();
      copies.forEach((m, original) => { m.opacity = original.opacity * (1 - (1 - t) ** 2); });
      invalidate();
      frame = requestAnimationFrame(fade);
    }
    if (!ghost) frame = requestAnimationFrame(fade);
    return restore;
  }, [obj, ghost, invalidate]);
  return <primitive object={obj} />;
}

function AssetModel({ prod, item, ghost }: Props) {
  const [obj, setObj] = useState<THREE.Object3D | null>(null);
  const [err, setErr] = useState(false);
  const dims = itemDims(item, prod);
  const mats = resolveMats(prod, item);
  const firstSlot = Object.values(mats)[0];
  const asset = prod.asset!;
  useEffect(() => {
    let alive = true;
    setErr(false);
    loadRaw(asset)
      .then((raw) => {
        if (!alive) return;
        const tint = firstSlot ? getMaterial(firstSlot) : undefined;
        const o = fitModel(raw, asset, dims, tint);
        o.scale.multiplyScalar(100);
        setObj(o);
      })
      .catch(() => alive && setErr(true));
    return () => {
      alive = false;
    };
  }, [asset.blobId, asset.fit, asset.rotX, asset.rotY, asset.keepMaterials, dims.w, dims.d, dims.h, firstSlot?.kind, firstSlot?.color]);
  if (err || !obj) {
    return (
      <mesh position={[0, dims.h / 2, 0]}>
        <boxGeometry args={[dims.w, dims.h, dims.d]} />
        <meshStandardMaterial color={err ? '#e5484d' : '#cfcac2'} transparent opacity={0.5} />
      </mesh>
    );
  }
  return <ModelObject obj={obj} ghost={ghost} />;
}

interface Props {
  item?: PlacedItem;
  prod: Product;
  ghost?: boolean;
  imageRef?: RefItem;
}

/** Model only (cm units, local origin = footprint centre on the floor). */
export const ItemModel = memo(
  function ItemModel({ item, prod, ghost, imageRef }: Props) {
    const imageUrl = useImageUrl(imageRef);
    const key = useMemo(
      () => JSON.stringify([prod.id, prod.model, prod.dims, prod.params, prod.mats, item?.dims, item?.params, item?.mats, ghost, imageUrl]),
      [prod.id, prod.model, prod.dims, prod.params, prod.mats, item?.dims, item?.params, item?.mats, ghost, imageUrl],
    );
    const obj = useMemo(() => (prod.asset ? null : buildProcedural(prod, item, { imageUrl })), [key]);
    useEffect(() => () => (obj ? disposeObject(obj) : undefined), [obj]);
    if (prod.asset) return <AssetModel prod={prod} item={item} ghost={ghost} />;
    return obj ? <ModelObject obj={obj} ghost={ghost} /> : null;
  },
  (prev, next) =>
    prev.prod === next.prod &&
    prev.ghost === next.ghost &&
    prev.item?.dims === next.item?.dims &&
    prev.item?.params === next.item?.params &&
    prev.item?.mats === next.item?.mats &&
    prev.imageRef?.id === next.imageRef?.id &&
    prev.imageRef?.blobId === next.imageRef?.blobId &&
    prev.imageRef?.url === next.imageRef?.url,
);

export function OutlineBox({ w, d, h, color, opacity = 0.9, y0 = 0, pad = 1.5 }: {
  w: number; d: number; h: number; color: string; opacity?: number; y0?: number; pad?: number;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const ref = useRef<THREE.LineBasicMaterial>(null);
  const geo = useMemo(() => {
    const box = new THREE.BoxGeometry(w + pad * 2, h + pad, d + pad * 2);
    const edges = new THREE.EdgesGeometry(box);
    box.dispose();
    return edges;
  }, [w, d, h, pad]);
  useEffect(() => () => geo.dispose(), [geo]);
  useLayoutEffect(() => {
    const mat = ref.current!;
    const before = mat.color.clone();
    const target = new THREE.Color(color);
    const from = mat.opacity;
    const start = performance.now();
    let frame = 0;
    function update(time: number) {
      const t = Math.min(1, Math.max(0, (time - start) / 120));
      mat.color.lerpColors(before, target, t);
      mat.opacity = from + (opacity - from) * t;
      mat.visible = mat.opacity > 0;
      invalidate();
      if (t < 1) frame = requestAnimationFrame(update);
    }
    update(prefersReducedMotion() || (!opacity && !from) ? start + 120 : start);
    return () => cancelAnimationFrame(frame);
  }, [color, opacity, invalidate]);
  return (
    <lineSegments geometry={geo} position={[0, y0 + h / 2, 0]} raycast={() => null} renderOrder={5}>
      <lineBasicMaterial ref={ref} depthTest={false} depthWrite={false} transparent opacity={0} />
    </lineSegments>
  );
}

export function Footprint({ w, d, color, opacity = 0.18, y = 0.8 }: { w: number; d: number; color: string; opacity?: number; y?: number }) {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, y, 0]} raycast={() => null} renderOrder={2}>
      <planeGeometry args={[w, d]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
    </mesh>
  );
}
