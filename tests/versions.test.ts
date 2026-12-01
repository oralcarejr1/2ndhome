import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleProject } from '../src/catalog/seed';
import { useScene } from '../src/scene/sceneState';
import { useStore } from '../src/store/store';

afterEach(() => {
  vi.useRealTimers();
  useScene.getState().set({ captureThumb: null });
  useStore.setState({ project: null, selection: [], past: [], future: [], saveState: 'saved' });
});

describe('version switching and quiet thumbnail persistence', () => {
  it('ignores setActiveVersion for the already-open version without clearing selection or undo history', () => {
    vi.useFakeTimers();
    const project = sampleProject();
    const activeId = project.activeVersionId;
    const captureThumb = vi.fn();
    useScene.getState().set({ captureThumb });
    useStore.setState({
      project,
      selection: [project.versions[0].items[0]?.id ?? 'item-1'],
      past: [project],
      future: [project],
      saveState: 'saved',
    });

    useStore.getState().setActiveVersion(activeId);

    const st = useStore.getState();
    expect(st.project?.activeVersionId).toBe(activeId);
    expect(st.selection.length).toBe(1);
    expect(st.past.length).toBe(1);
    expect(st.future.length).toBe(1);
    expect(captureThumb).not.toHaveBeenCalled();
  });

  it('captures a thumbnail and switches activeVersionId when opening a different version', () => {
    vi.useFakeTimers();
    const project = sampleProject();
    const second = { ...JSON.parse(JSON.stringify(project.versions[0])), id: 'v-alt', name: '안 2' };
    project.versions.push(second);
    const captureThumb = vi.fn();
    useScene.getState().set({ captureThumb });
    useStore.setState({
      project,
      selection: ['item-1'],
      past: [project],
      future: [],
      saveState: 'saved',
    });

    useStore.getState().setActiveVersion('v-alt');

    const st = useStore.getState();
    expect(captureThumb).toHaveBeenCalledTimes(1);
    expect(st.project?.activeVersionId).toBe('v-alt');
    expect(st.saveState).toBe('saved');
    expect(st.selection).toEqual([]);
    expect(st.past).toEqual([]);
    expect(st.future).toEqual([]);
  });

  it('keeps saveState calm during quiet thumbnail updates while flagging real edits as saving', () => {
    vi.useFakeTimers();
    const project = sampleProject();
    useStore.setState({ project, saveState: 'saved' });

    useStore.getState().mutate(
      (p) => {
        p.versions[0].thumb = 'data:image/jpeg;base64,thumb';
      },
      false,
      true,
    );
    expect(useStore.getState().saveState).toBe('saved');

    useStore.getState().mutateVersion((v) => {
      v.notes = '수정됨';
    }, false);
    expect(useStore.getState().saveState).toBe('saving');
  });
});
