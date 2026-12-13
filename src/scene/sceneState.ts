import { create } from 'zustand';
import type { CameraPose } from '../types';
import type { SnapGuide } from '../lib/snap';

export interface Ghost {
  x: number;
  z: number;
  y: number;
  rot: number;
  valid: boolean;
  reason?: string;
}

export interface SavedCamera {
  pos: [number, number, number];
  target: [number, number, number];
}

export interface PlanViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ScreenRect { left: number; top: number; right: number; bottom: number }
export interface CanvasMenu { x: number; y: number; hits: string[] }

type CameraRequest = {
  preset: 'iso' | 'window' | 'entry' | 'desk' | 'focus' | 'zoom' | 'saved';
  x?: number;
  z?: number;
  y?: number;
  span?: number;
  f?: number;
  pose?: CameraPose;
};

interface SceneState {
  anchor: ScreenRect | null;
  menu: CanvasMenu | null;
  box: ScreenRect | null;
  guides: SnapGuide[];
  ghost: Ghost | null;
  ghostManualRot: boolean;
  /** name of the furniture the placed / dragged item is being put on top of */
  stackOn: string | null;
  dragging: boolean;
  moveOrigin: { id: string; ids: string[]; x: number; z: number } | null;
  rotating: { id: string; rot: number; x: number; y: number; z: number } | null;
  measures: { a: [number, number, number]; b: [number, number, number] }[];
  measureStart: [number, number, number] | null;
  measureHover: [number, number, number] | null;
  walkEye: number | null;
  walkPos: { x: number; z: number; yaw: number; tele?: boolean } | null;
  walkPose: 'stand' | 'sit' | 'lie';
  walkSurface: number;
  walkTarget: { x: number; z: number; t: number } | null;
  camReq: CameraRequest | null;
  captureView: (() => CameraPose) | null;
  camSaved: Record<string, SavedCamera>;
  planVb: Record<string, PlanViewBox>;
  captureThumb: (() => void) | null;
  set: (p: Partial<SceneState>) => void;
}

export const useScene = create<SceneState>((set) => ({
  anchor: null,
  menu: null,
  box: null,
  guides: [],
  ghost: null,
  ghostManualRot: false,
  stackOn: null,
  dragging: false,
  moveOrigin: null,
  rotating: null,
  measures: [],
  measureStart: null,
  measureHover: null,
  walkEye: null,
  walkPos: null,
  walkPose: 'stand',
  walkSurface: 45,
  walkTarget: null,
  camReq: null,
  captureView: null,
  camSaved: {},
  planVb: {},
  captureThumb: null,
  set: (p) => set(p),
}));

export function requestCamera(preset: CameraRequest['preset'], extra: Omit<CameraRequest, 'preset'> = {}) {
  useScene.getState().set({ camReq: { preset, ...extra } });
}

/** Live virtual joystick vector for 1st-person mobile walkthrough (read in useFrame with zero re-renders). */
export const walkJoy = { fx: 0, fz: 0 };

/** Live horizontal forward direction of the active 3D/top camera (XZ plane) for screen-relative nudge controls. */
export const camForward = { x: 0, z: -1 };
