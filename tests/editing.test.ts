import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleProject } from '../src/catalog/seed';
import { computeIssues } from '../src/lib/analysis';
import { parseNumber } from '../src/lib/numeric';
import { activeVersion, useStore } from '../src/store/store';

describe('number fields', () => {
  it('converts explicit lengths and respects parentheses and operator precedence', () => {
    expect(parseNumber('1m + 20cm / 2 - 10mm', { unit: 'cm' })).toEqual({ value: 109 });
    expect(parseNumber('-(2 + 4) * .5m', { unit: 'cm' })).toEqual({ value: -300 });
    expect(parseNumber('1,2m - 4', { unit: 'mm' })).toEqual({ value: 1196 });
    expect(parseNumber('90° - 45', { unit: '°' })).toEqual({ value: 45 });
    expect(parseNumber('0.1 + 0.2')).toEqual({ value: 0.3 });
  });
  it.each(['', '1 / 0', '4 / (1-1)', '2**4', '1.2.3', '15in', '2 3', '10cm2', '3+', '(3', 'Math.random()', '('.repeat(200)])('rejects %s', (input) => {
    expect(parseNumber(input, { unit: 'cm' }).error).toBeTruthy();
  });
  it('keeps out-of-range values, mixed units and fractional counts out of the project', () => {
    expect(parseNumber('-1cm', { unit: 'cm', min: 0 }).error).toBeTruthy();
    expect(parseNumber('4', { max: 3 }).error).toBeTruthy();
    expect(parseNumber('12mm', { unit: '°' }).error).toBeTruthy();
    expect(parseNumber('2.5', { unit: '개' }).error).toBeTruthy();
  });
  it('reads thousands separators and the field unit typed after a price or count', () => {
    expect(parseNumber('120,000', { unit: '원' })).toEqual({ value: 120000 });
    expect(parseNumber('1,200,000원', { unit: '원' })).toEqual({ value: 1200000 });
    expect(parseNumber('3개', { unit: '개' })).toEqual({ value: 3 });
    expect(parseNumber('1,5m', { unit: 'cm' })).toEqual({ value: 150 });
    expect(parseNumber('3원', { unit: 'cm' }).error).toBeTruthy();
  });
});

const state = useStore.getState;
const first = () => activeVersion(state().project)!.items[0];
describe('edit sessions', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const project = sampleProject();
    useStore.setState({ project, selection: [project.versions[0].items[0].id], past: [], future: [], saveState: 'saved' });
  });
  afterEach(() => {
    state().finishEdit(true);
    useStore.setState({ project: null, selection: [], past: [], future: [], saveState: 'saved', toast: null });
    vi.useRealTimers();
  });
  it('renders intermediate coordinates but only persists and records one final edit', () => {
    const x = first().x;
    const finish = state().beginEdit();
    for (let i = 1; i <= 5; i++) state().updateItems(state().selection, (it) => (it.x = x + i));
    expect(first().x).toBe(x + 5);
    expect(state().past).toHaveLength(0);
    expect(state().saveState).toBe('saved');
    finish();
    finish();
    expect(state().past).toHaveLength(1);
    expect(state().saveState).toBe('saving');
    state().undo();
    expect(first().x).toBe(x);
    state().redo();
    expect(first().x).toBe(x + 5);
  });
  it('restores selection, project and redo on cancel without creating an undo step', () => {
    const { project, selection } = state();
    useStore.setState({ future: [project!] });
    const finish = state().beginEdit();
    state().duplicateSelected();
    finish(true);
    expect(state().selection).toEqual(selection);
    expect(state().project).toBe(project);
    expect(state().past).toHaveLength(0);
    expect(state().future).toEqual([project]);
    expect(state().saveState).toBe('saved');
  });
  it('ignores no-op gestures and late completion of a previous session', () => {
    const finish = state().beginEdit();
    const x = first().x;
    state().updateItems(state().selection, (it) => it.x++);
    state().updateItems(state().selection, (it) => it.x--);
    const current = state().beginEdit();
    expect(state().past).toHaveLength(0);
    state().updateItems(state().selection, (it) => it.x++);
    finish(true);
    expect(first().x).toBe(x + 1);
    current();
    expect(state().past).toHaveLength(1);
  });

  it('duplicates in selection order, preserves spacing and keeps copies independent', () => {
    const source = activeVersion(state().project)!.items.slice(0, 2).reverse();
    const ids = state().duplicateItems(source.map((it) => it.id), 0);
    const items = activeVersion(state().project)!.items;
    const copies = ids.map((id) => items.find((it) => it.id === id)!);
    expect(copies.map(({ x, z }) => [x, z])).toEqual(source.map(({ x, z }) => [x, z]));
    expect(copies.every((it) => !it.locked)).toBe(true);
    expect(state().past).toHaveLength(1);
    state().undo();
    expect(activeVersion(state().project)!.items).toHaveLength(items.length - 2);
    expect(state().selection).toEqual([]);
  });

  it('rotates a multi-selection around one pivot and skips locked items on removal', () => {
    const start = activeVersion(state().project)!.items.slice(0, 3);
    const [a, b, locked] = start;
    state().updateItems([locked.id], (it) => (it.locked = true));
    state().select(start.map((it) => it.id));
    state().rotateSelected(90);
    const [left, right, fixed] = activeVersion(state().project)!.items;
    expect(left.x - right.x).toBeCloseTo(a.z - b.z);
    expect(left.z - right.z).toBeCloseTo(b.x - a.x);
    expect(fixed.x).toBe(locked.x);
    expect(fixed.rot).toBe(locked.rot);
    const before = state().project;
    state().removeSelected();
    expect(state().selection).toEqual([locked.id]);
    expect(state().toast?.undo).toBe(before);
    state().undo();
    expect(state().project).toBe(before);
    expect(state().toast).toBeNull();
  });
});


describe('placement preview', () => {
  it('matches full validation when the new piece comes after the obstacle', () => {
    const p = sampleProject();
    const v = p.versions[0];
    const probe = { ...v.items[0], id: 'probe', locked: false };
    const scene = { ...v, items: [...v.items, probe] };
    const result = computeIssues(p, scene, probe.id);
    expect([...result.keys()]).toEqual([probe.id]);
    expect(result.get(probe.id)).toEqual(computeIssues(p, scene).get(probe.id));
    expect(result.get(probe.id)?.some((issue) => issue.level === 'bad')).toBe(true);
  });

  it('flags outside placements and ignores hidden pieces', () => {
    const p = sampleProject();
    const v = p.versions[0];
    const probe = { ...v.items[0], id: 'probe', locked: false };
    const items = [{ ...v.items[0], hidden: true }, probe];
    const issues = () => computeIssues(p, { ...v, items }, probe.id).get(probe.id) ?? [];
    expect(issues().some((issue) => issue.level === 'bad')).toBe(false);
    probe.x = -1e5;
    expect(issues().some((issue) => issue.msg.includes('밖'))).toBe(true);
  });

  it('warns about a curtain taller than the ceiling without blocking placement', () => {
    const p = sampleProject();
    p.plan.ceiling = 225;
    const v = p.versions[0];
    const curtain = { id: 'curtain', productId: 'gen-curtain', x: v.items[0].x, z: v.items[0].z, y: 0, rot: 0 };
    const issues = computeIssues(p, { ...v, items: [...v.items, curtain] }, curtain.id).get(curtain.id) ?? [];
    expect(issues.some((issue) => issue.msg.includes('천장') && issue.level === 'warn')).toBe(true);
    expect(issues.some((issue) => issue.level === 'bad')).toBe(false);
  });
});
