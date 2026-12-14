import { held } from './scene/drag';
import { refreshPlacement } from './scene/placement';
import { EditRange } from './ui/Numeric';
import { Presence, Tooltips, useDismiss as useOutsideClose, usePanelLayout } from './ui/Chrome';
import { Ellipsis, Focus, Maximize, MousePointer2, Wallet, RotateCcw, Bookmark, Trash2 } from 'lucide-react';
import {
  Box,
  BrickWall,
  Camera,
  Check,
  ChevronDown,
  Columns2,
  Crosshair,
  Eye,
  Footprints,
  HelpCircle,
  Layers,
  LayoutGrid,
  Minus,
  Moon,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Redo2,
  Ruler,
  SlidersHorizontal,
  Sofa,
  Sun,
  Undo2,
  User,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SelectionTools } from './ui/SelectionTools';
import { focusSelection } from './scene/selection';
import { anthro, ideals } from './lib/ergonomics';
import { fmtWon, uid } from './lib/geometry';
import { isTouchOnlyDevice, type SheetDetent } from './lib/touch';
import { requestCamera, useScene } from './scene/sceneState';
import { Viewport } from './scene/Viewport';
import { ViewportBoundary } from './scene/ViewportBoundary';
import { activeVersion, getProduct, syncText, useStore } from './store/store';
import type { Product } from './types';
import { mainAvatar, updateAvatar } from './ui/actions';
import { CatalogPanel } from './ui/CatalogPanel';
import { dataUrlToBlob, download, Modal } from './ui/common';
import { useLayoutTotals } from './ui/ergo';
import { Inspector } from './ui/Inspector';
import { LoginScreen } from './ui/Login';
import { NudgePad, SheetGrabber, WalkJoystick } from './ui/MobileControls';
import { Moodboard } from './ui/Moodboard';
import { PlanEditor } from './ui/PlanEditor';
import { ProductEditor } from './ui/ProductEditor';
import { CompareModal, HumanPanel, LayoutListPanel, VersionsPanel } from './ui/StudioPanels';

type LeftTab = 'catalog' | 'placed' | 'human' | 'versions';

const TIMES: { id: string; label: string; short: string; hour: number; lamps: boolean }[] = [
  { id: 'morning', label: '아침 8시', short: '아침', hour: 8, lamps: false },
  { id: 'noon', label: '한낮 13시', short: '낮', hour: 13, lamps: false },
  { id: 'golden', label: '노을 17시', short: '노을', hour: 17, lamps: false },
  { id: 'night', label: '밤 + 조명', short: '밤', hour: 21, lamps: true },
];

const WALL_MODES: { id: 'auto' | 'full' | 'low' | 'hidden'; label: string }[] = [
  { id: 'auto', label: '자동 투시' },
  { id: 'full', label: '전체 벽' },
  { id: 'low', label: '낮은 벽' },
  { id: 'hidden', label: '벽 숨김' },
];

function useIsMobile() {
  const q = '(max-width: 760px)';
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mm = window.matchMedia(q);
    const f = () => setM(mm.matches);
    mm.addEventListener('change', f);
    return () => mm.removeEventListener('change', f);
  }, []);
  return m;
}

export default function App() {
  const ready = useStore((s) => s.ready);
  const gate = useStore((s) => s.gate);
  const init = useStore((s) => s.init);
  useEffect(() => {
    void init();
  }, [init]);
  if (gate === 'login') return <><LoginScreen /><Tooltips /></>;
  if (!ready) return <div className="studio-loading">불러오는 중…</div>;
  return <Studio />;
}

function Studio() {
  const project = useStore((s) => s.project)!;
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const leftOpen = useStore((s) => s.leftOpen);
  const rightOpen = useStore((s) => s.rightOpen);
  const selection = useStore((s) => s.selection);
  const placing = useStore((s) => s.placing);
  const placingPerson = useStore((s) => s.placingPerson);
  const measure = useStore((s) => s.measure);
  const toast = useStore((s) => s.toast);
  const canUndoDelete = useStore((s) => !!s.toast?.undo && s.past[s.past.length - 1] === s.toast.undo);
  const isMobile = useIsMobile();
  const layout = usePanelLayout(isMobile);
  const focusMode = useStore((s) => s.focusMode);
  const dragging = useScene((s) => s.dragging);
  const [leftTab, setLeftTab] = useState<LeftTab>('catalog');
  const [splitMood, setSplitMood] = useState(false);
  const [editPlan, setEditPlan] = useState(false);
  useEffect(() => {
    if (placing || placingPerson) setEditPlan(false);
  }, [placing, placingPerson]);
  const [planPanelEl, setPlanPanelEl] = useState<HTMLDivElement | null>(null);
  const [compare, setCompare] = useState(false);
  const [editor, setEditor] = useState<{ base?: Product; importUrl?: string } | null>(null);
  const [help, setHelp] = useState(false);
  const [mtab, setMtab] = useState<'left' | 'right' | 'none'>('none');
  const [sheetSize, setSheetSize] = useState<'half' | 'full'>('half');
  const [sheetDragY, setSheetDragY] = useState(0);
  const [nudgeOpen, setNudgeOpen] = useState(false);
  const [toastOn, setToastOn] = useState(false);
  const v = activeVersion(project)!;
  const furnCount = v.items.filter((i) => !i.locked).length;
  const touchOnly = isTouchOnlyDevice();

  const walkPanelsRef = useRef<{ left: boolean; right: boolean } | null>(null);
  const prevViewRef = useRef(view);

  useEffect(() => {
    if (!toast) return;
    setToastOn(true);
    const t = setTimeout(() => { setToastOn(false); useStore.setState({ toast: null }); }, toast.undo ? 5500 : 2600);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!selection.length || (isMobile && mtab !== 'none')) setNudgeOpen(false);
  }, [selection.length, isMobile, mtab]);

  // Auto-collapse side panels when entering 1st-person walk mode, and restore on exit
  useEffect(() => {
    const prev = prevViewRef.current;
    prevViewRef.current = view;
    if (view === 'walk' && prev !== 'walk') {
      const st = useStore.getState();
      walkPanelsRef.current = { left: st.leftOpen, right: st.rightOpen };
      useStore.setState({ leftOpen: false, rightOpen: false });
      if (isMobile) setMtab('none');
      setNudgeOpen(false);
    } else if (prev === 'walk' && view !== 'walk' && walkPanelsRef.current) {
      useStore.setState({ leftOpen: walkPanelsRef.current.left, rightOpen: walkPanelsRef.current.right });
      walkPanelsRef.current = null;
    }
  }, [view, isMobile]);

  useKeys(view === '2d' && editPlan);

  const closeMobileSheet = () => {
    setMtab('none');
    setSheetDragY(0);
  };

  const openMobileSheet = (tab: 'left' | 'right') => {
    setMtab(tab);
    setSheetSize('half');
    setSheetDragY(0);
  };

  const handleSheetDetent = (next: SheetDetent) => {
    setSheetDragY(0);
    if (next === 'closed') setMtab('none');
    else setSheetSize(next);
  };

  const toggleEditPlan = (on: boolean) => {
    setEditPlan(on);
    if (on) {
      useStore.getState().select([]);
      setSplitMood(false);
      useStore.setState({ rightOpen: true });
    }
  };

  const stage3d = view === '3d' || view === 'top' || view === 'walk';
  const planEditActive = view === '2d' && editPlan;
  const showSelectionBar =
    (view === '3d' || view === 'top' || (view === '2d' && !editPlan)) &&
    !dragging && !focusMode &&
    selection.length > 0 &&
    !placing &&
    !placingPerson &&
    !measure &&
    !(isMobile && mtab !== 'none');

  const toggleSplitMood = () => {
    setSplitMood((prev) => {
      const next = !prev;
      if (next) useStore.setState({ rightOpen: true });
      return next;
    });
  };

  const openInspector = () => {
    if (isMobile) {
      setSplitMood(false);
      useStore.setState({ rightOpen: true });
      openMobileSheet('right');
      return;
    }
    if (rightOpen && !splitMood) {
      useStore.setState({ rightOpen: false });
    } else {
      setSplitMood(false);
      useStore.setState({ rightOpen: true });
    }
  };

  const mobileSheetCls = isMobile
    ? (sheetSize === 'full' ? ' sheet-full' : '') + (sheetDragY !== 0 ? ' sheet-dragging' : '')
    : '';
  const mobileSheetStyle = isMobile && sheetDragY !== 0 ? { transform: `translateY(${Math.max(-180, sheetDragY)}px)` } : undefined;
  const rightSheetTitle = splitMood ? '무드보드 레퍼런스' : planEditActive ? '2D 도면 편집' : selection.length > 0 ? '선택 가구 속성' : '공간 마감';

  return (
    <div className={'studio-root' + (focusMode ? ' focused' : '') + (mtab !== 'none' && isMobile ? ' sheet-open' : '')}
      style={layout.style} data-view={view}>
      <main className="center-stage">
        <div className="drawing">
        <div style={{ position: 'absolute', inset: 0, display: stage3d ? 'block' : 'none' }}>
          <ViewportBoundary onOpenPlan={() => setView('2d')}>
            <Viewport />
          </ViewportBoundary>
        </div>
        {view === '2d' && <PlanEditor editing={editPlan} onToggleEdit={toggleEditPlan} panelEl={planPanelEl} />}
        </div>
        {view === 'mood' && <Moodboard />}

        <Header
          isMobile={isMobile}
          onToggleLeft={() => {
            if (isMobile) {
              if (mtab === 'left') closeMobileSheet();
              else openMobileSheet('left');
            } else useStore.setState({ leftOpen: !leftOpen });
          }}
          onOpenTab={(tab) => {
            setLeftTab(tab);
            if (view === 'mood' || view === 'walk') setView('3d');
            if (isMobile) openMobileSheet('left');
            else useStore.setState({ leftOpen: true });
          }}
          splitMood={splitMood}
          onSplitMood={toggleSplitMood}
          onHelp={() => setHelp(true)}
        />

        {view !== 'mood' && (
          <aside
            className={'left-panel' + (!leftOpen ? ' collapsed' : '') + (isMobile && mtab !== 'left' ? ' m-hidden' : '') + mobileSheetCls}
            style={mtab === 'left' ? mobileSheetStyle : undefined}
          >
            {layout.handle('left')}
            {isMobile && <SheetGrabber size={sheetSize} label="카탈로그 · 목록" onChangeSize={handleSheetDetent} onDragOffset={setSheetDragY} />}
            <div className="left-tabs" style={{ '--tab': ['catalog', 'placed', 'human', 'versions'].indexOf(leftTab) } as React.CSSProperties}>
              {(
                [
                  ['catalog', '카탈로그'],
                  ['placed', `배치 ${furnCount}`],
                  ['human', '동선'],
                  ['versions', '버전'],
                ] as [LeftTab, string][]
              ).map(([id, l]) => (
                <button key={id} className={leftTab === id ? 'on' : ''} onClick={() => setLeftTab(id)}>
                  <span>{l}</span>
                </button>
              ))}
            </div>
            <div className="left-panel-content">
              {leftTab === 'catalog' && (
                <CatalogPanel
                  isMobile={isMobile}
                  onPlaced={() => { setEditPlan(false); if (isMobile) closeMobileSheet(); }}
                  onCustom={(base, importUrl) => setEditor({ base, importUrl })}
                />
              )}
              {leftTab === 'placed' && <LayoutListPanel onFocusDone={isMobile ? closeMobileSheet : undefined} />}
              {leftTab === 'human' && <HumanPanel onFocusDone={isMobile ? closeMobileSheet : undefined} />}
              {leftTab === 'versions' && <VersionsPanel onCompare={() => setCompare(true)} />}
            </div>
          </aside>
        )}

        {view !== 'mood' && (
          <aside
            className={'right-panel' + (!rightOpen ? ' collapsed' : '') + (isMobile && mtab !== 'right' ? ' m-hidden' : '') + mobileSheetCls}
            style={mtab === 'right' ? mobileSheetStyle : undefined}
          >
            {layout.handle('right')}
            {isMobile && <SheetGrabber size={sheetSize} label={rightSheetTitle} onChangeSize={handleSheetDetent} onDragOffset={setSheetDragY} />}
            {splitMood ? (
              <div className="right-panel-inner">
                <div className="drawer-subhead">
                  <span>무드보드 레퍼런스</span>
                  <button className="icon-xs" onClick={() => setSplitMood(false)} aria-label="속성 패널로 돌아가기">
                    <X size={14} />
                  </button>
                </div>
                <div className="right-panel-body">
                  <Moodboard compact />
                </div>
              </div>
            ) : planEditActive ? (
              <div className="panel-scroll" ref={setPlanPanelEl} />
            ) : (
              <Inspector />
            )}
          </aside>
        )}

        {(view === '3d' || view === 'top') && <ViewportHud />}
        <SelectionTools visible={showSelectionBar}
            inspectorOpen={isMobile ? mtab === 'right' : rightOpen && !splitMood}
            onToggleInspector={openInspector}
            nudgeOpen={nudgeOpen}
            onToggleNudge={() => setNudgeOpen((x) => !x)}
        />
        {showSelectionBar && nudgeOpen && <NudgePad onClose={() => setNudgeOpen(false)} />}
        {(view === '3d' || view === 'top' || view === '2d') && <CameraBar isMobile={isMobile} />}
        {view === 'walk' && (isMobile || touchOnly) && <WalkJoystick />}
        {view === 'walk' && <PovHud isMobile={isMobile || touchOnly} />}
        <PlaceHint isMobile={isMobile || touchOnly} />
        <HeatLegend />
        <Presence>{toastOn && toast && (
          <div className="studio-toast raised" role="status">
            {toast.msg}
            {canUndoDelete && <button onClick={() => {
              const s = useStore.getState();
              if (s.past[s.past.length - 1] === toast.undo) s.undo();
            }}>실행 취소</button>}
          </div>
        )}</Presence>
      </main>

      {isMobile && view !== 'mood' && (
        <nav className="mobile-tabs">
          <button className={mtab === 'left' ? 'on' : ''} onClick={() => (mtab === 'left' ? closeMobileSheet() : openMobileSheet('left'))}>
            <Sofa size={16} /> 카탈로그·목록
          </button>
          <button
            className={mtab === 'right' ? 'on' : ''}
            onClick={() => {
              useStore.setState({ rightOpen: true });
              if (mtab === 'right') closeMobileSheet();
              else openMobileSheet('right');
            }}
          >
            <SlidersHorizontal size={16} />
            <span>{selection.length > 0 ? '선택 속성' : '속성·마감'}</span>
            {selection.length > 0 && <em className="mobile-tab-dot" aria-hidden="true" />}
          </button>
          <button className={mtab === 'none' ? 'on' : ''} onClick={closeMobileSheet}>
            <Box size={16} /> 화면 크게
          </button>
        </nav>
      )}
      <Presence>{editor && <ProductEditor base={editor.base} importUrl={editor.importUrl} onClose={() => setEditor(null)} />}</Presence>
      <Presence>{compare && <CompareModal onClose={() => setCompare(false)} />}</Presence>
      <Presence>{help && <Help onClose={() => setHelp(false)} isMobile={isMobile || touchOnly} />}</Presence>
      <ShotModal />
      <Tooltips />
    </div>
  );
}

// ------------------------------------------------------------------ floating 3-zone header
function Header({ isMobile, onToggleLeft, onOpenTab, splitMood, onSplitMood, onHelp }: {
  isMobile: boolean;
  onToggleLeft: () => void;
  onOpenTab: (tab: LeftTab) => void;
  splitMood: boolean;
  onSplitMood: () => void;
  onHelp: () => void;
}) {
  const project = useStore((s) => s.project)!;
  const view = useStore((s) => s.view);
  const leftOpen = useStore((s) => s.leftOpen);
  const rightOpen = useStore((s) => s.rightOpen);
  const theme = useStore((s) => s.theme);
  const past = useStore((s) => s.past.length);
  const future = useStore((s) => s.future.length);
  const sync = useStore((s) => s.sync);
  const syncBackend = useStore((s) => s.syncBackend);
  const saveState = useStore((s) => s.saveState);
  const { setView, toggleTheme, syncNow, setActiveVersion, undo, redo, requestShot } = useStore.getState();
  const totals = useLayoutTotals();
  const v = activeVersion(project)!;
  const [pop, setPop] = useState<'versions' | 'more' | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useOutsideClose(!!pop, ref, () => setPop(null));
  const st = syncText(sync, syncBackend);
  const saved = saveState === 'saved';
  const label = saved ? st.shared ? '동기화됨' : '기기에 저장됨' : saveState === 'saving' ? '저장 중' : sync === 'server' ? '연결 대기' : '저장 실패';
  const modes = [
    ['3d', '3D', Box], ['2d', '2D', LayoutGrid], ['walk', '1인칭', Footprints], ['mood', '무드보드', Palette],
  ] as const;
  const mode = modes.findIndex(([id]) => id === (view === 'top' ? '3d' : view));
  const tools = view !== 'mood' && view !== 'walk';
  return (
    <header className="studio-header">
      <div className="header-pill header-pill-left">
        {tools && !isMobile && <button className="icon-pill" onClick={onToggleLeft} aria-label={leftOpen ? '카탈로그 접기' : '카탈로그 열기'} data-tip="카탈로그 열기 · 접기 ([)">
          {leftOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
        </button>}
        <button className="project-status" onClick={() => void syncNow()} data-tip={project.name + ' · ' + st.long + ' · 지금 저장 (⌘/Ctrl S)'}>
          <span className="brand-title">{project.name}</span>
          <span className="sync-state" aria-live="polite"><i className={'sync-pip st-' + saveState} />{label}</span>
        </button>
        <button className="icon-pill" disabled={!past} data-reason="되돌릴 작업이 없습니다" onClick={undo} data-tip="실행 취소 (⌘/Ctrl Z)" aria-label="실행 취소"><Undo2 /></button>
        <button className="icon-pill" disabled={!future} data-reason="다시 실행할 작업이 없습니다" onClick={redo} data-tip="다시 실행 (⌘/Ctrl Shift Z)" aria-label="다시 실행"><Redo2 /></button>
      </div>
      <nav className="mode-switcher" aria-label="화면 모드" style={{ '--tab': mode } as React.CSSProperties}>
        {modes.map(([id, title, Icon], i) => (
          <button key={id} className={i === mode ? 'on' : ''} aria-pressed={i === mode} onClick={() => setView(id)} data-tip={title + ' (' + (i + 1) + ')'}>
            <Icon /><span>{title}</span>
          </button>
        ))}
      </nav>
      <div className="header-pill header-pill-right" ref={ref}>
        <button className="ver-trigger" onClick={() => onOpenTab('placed')} aria-label="예산" data-tip={'예산 · ' + fmtWon(totals.total)}>
          <Wallet /><span className="budget-value mono">{fmtWon(totals.total)}</span>
        </button>
        <button className={'ver-trigger' + (pop === 'versions' ? ' on' : '')} onClick={() => setPop(pop === 'versions' ? null : 'versions')} aria-label="버전" aria-expanded={pop === 'versions'} data-tip={'버전 · ' + v.name}>
          <Layers /><span className="ver-trigger-name">{v.name}</span><ChevronDown className="chevron" />
        </button>
        <button className={'icon-pill' + (pop === 'more' ? ' on' : '')} onClick={() => setPop(pop === 'more' ? null : 'more')} aria-label="더보기" aria-expanded={pop === 'more'}><Ellipsis /></button>
        {tools && !isMobile && <button className="icon-pill" onClick={() => useStore.setState({ rightOpen: !rightOpen })} aria-label={rightOpen ? '속성 접기' : '속성 열기'} data-tip="속성 열기 · 접기 (])">
          {rightOpen ? <PanelRightClose /> : <PanelRightOpen />}
        </button>}
        <Presence>{pop === 'versions' && (
          <div className="popover-menu ver-popover">
            <div className="popover-head">배치 버전</div>
            <div className="popover-list">
              {[...project.versions].sort((a,b) => b.updatedAt - a.updatedAt).map((ver) => (
                <button key={ver.id} className={'popover-item' + (ver.id === v.id ? ' on' : '')} onClick={() => { setActiveVersion(ver.id); setPop(null); }}>
                  <span className="popover-item-title">{ver.name}</span>{ver.id === v.id && <Check />}
                </button>
              ))}
            </div>
            <button className="popover-action" onClick={() => { setPop(null); onOpenTab('versions'); }}>버전 관리 · 비교</button>
          </div>
        )}</Presence>
        <Presence>{pop === 'more' && (
          <div className="popover-menu ver-popover more-menu">
            {tools && <LayerSettings />}
            <div className="menu-actions" onClick={() => setPop(null)}>
              {tools && !isMobile && <button className={'popover-item' + (splitMood && rightOpen ? ' on' : '')} onClick={onSplitMood}><Columns2 />무드보드 함께 보기</button>}
              {view !== 'mood' && view !== '2d' && <button className="popover-item" onClick={requestShot}><Camera />화면 캡처</button>}
              {!isMobile && view !== 'mood' && <button className="popover-item" onClick={() => useStore.setState({ focusMode: true })}><Focus />집중 모드<kbd>Tab</kbd></button>}
              <button className="popover-item" onClick={toggleTheme}>{theme === 'dark' ? <Sun /> : <Moon />}{theme === 'dark' ? '라이트 모드' : '다크 모드'}</button>
              <button className="popover-item" onClick={onHelp}><HelpCircle />조작 가이드</button>
            </div>
          </div>
        )}</Presence>
      </div>
    </header>
  );
}

function switchTool(measure = false) {
  useStore.getState().cancelPlacing();
  useStore.setState({ measure });
  useScene.getState().set({ measureStart: null, measureHover: null });
}

function LayerSettings() {
  const show = useStore((s) => s.show);
  const snap = useStore((s) => s.snap);
  const view = useStore((s) => s.view);
  const { setShow, setSnap } = useStore.getState();
  return (
    <div className="layer-settings">
      {view !== '2d' && <>
        <label className="wall-picker"><BrickWall />벽
          <select className="inp" aria-label="벽 표시" value={show.walls} onChange={(e) => setShow({ walls: e.target.value as typeof show.walls })}>
            {WALL_MODES.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
          </select>
        </label>
        {([['dims', '치수와 여유 공간'], ['clearance', '사용 공간'], ['heatmap', '동선 폭'], ['grid', '격자'], ['labels', '이름표']] as const)
          .map(([key, name]) => <label className="chk-row" key={key}>
            <input type="checkbox" checked={show[key]} onChange={(e) => setShow({ [key]: e.target.checked })} />{name}
          </label>)}
      </>}
      <label className="chk-row"><input type="checkbox" checked={show.collisions} onChange={(e) => setShow({ collisions: e.target.checked })} />겹침 표시</label>
      <label className="chk-row" data-tip="드래그 중 S를 누르면 스냅을 잠시 끕니다">
        <input type="checkbox" checked={snap.walls && snap.objects} onChange={(e) => setSnap({ walls: e.target.checked, objects: e.target.checked, grid: e.target.checked ? 1 : 0, angle: e.target.checked ? 15 : 0 })} />자석 스냅
      </label>
    </div>
  );
}

function ViewportHud() {
  const project = useStore((s) => s.project)!;
  const show = useStore((s) => s.show);
  const measure = useStore((s) => s.measure);
  const placing = useStore((s) => s.placing || s.placingPerson);
  const view = useStore((s) => s.view);
  const { setShow, mutateVersion } = useStore.getState();
  const v = activeVersion(project)!;
  const f = v.finishes;
  const avatar = mainAvatar(project, v);
  const [pop, setPop] = useState<'light' | null>(null);
  const hudRef = useRef<HTMLDivElement>(null);
  useOutsideClose(!!pop, hudRef, () => setPop(null));
  const curTime = TIMES.find((t) => Math.abs(t.hour - f.hour) < 1.5 && t.lamps === f.lampsOn);
  useEffect(() => { setPop(null); }, [view]);
  return (
    <div className={'viewport-hud' + (pop ? ' pop-open' : '')} ref={hudRef} role="toolbar" aria-label="배치 도구">
      <button className={'hud-btn' + (!measure && !placing ? ' on' : '')} onClick={() => switchTool()} aria-label="선택" data-tip="선택 (V)"><MousePointer2 /><span>선택</span></button>
      <button className={'hud-btn' + (measure ? ' on' : '')} onClick={() => switchTool(!measure)} aria-pressed={measure} aria-label="줄자" data-tip="줄자 (M)"><Ruler /><span>줄자</span></button>
      {view !== '2d' && <>
        <button className={'hud-btn' + (show.people && avatar ? ' accent' : '')}
          onClick={() => avatar ? setShow({ people: !show.people }) : updateAvatar({})} aria-label="아바타" data-tip="아바타 표시 · 숨기기 (A)">
          <User /><span>아바타</span>
        </button>
        <button className={'hud-btn' + (pop ? ' on' : '')} onClick={() => setPop(pop ? null : 'light')} aria-label="채광" data-tip="채광과 조명" aria-expanded={!!pop}>
          <Sun /><span>채광</span>
        </button>
      </>}
      <Presence>{pop === 'light' && (
        <div className="hud-popover">
          <div className="popover-head">채광 · 조명</div>
          <div className="seg-grid-4" style={{ marginBottom: 10 }}>
            {TIMES.map((t) => (
              <button
                key={t.id}
                className={'seg-btn' + (curTime?.id === t.id ? ' on' : '')}
                onClick={() => mutateVersion((vv) => Object.assign(vv.finishes, { hour: t.hour, lampsOn: t.lamps }))}
              >
                {t.short}
              </button>
            ))}
          </div>
          <div className="insp-label-row">
            <span className="mini-cap" style={{ margin: 0 }}>시간대</span>
            <b className="mono" style={{ fontSize: 12 }}>{Math.floor(f.hour)}:{f.hour % 1 >= 0.5 ? '30' : '00'}</b>
          </div>
          <EditRange
            aria-label="채광 시간대"
            min={5}
            max={23}
            step={0.5}
            value={f.hour}
            onChange={(e) => mutateVersion((vv) => (vv.finishes.hour = +e.target.value), false)}
            style={{ width: '100%', margin: '6px 0 10px' }}
          />
          <div className="seg-grid-2">
            <button className={'toggle-pill' + (f.lampsOn ? ' on' : '')} onClick={() => mutateVersion((vv) => (vv.finishes.lampsOn = !vv.finishes.lampsOn))}>
              <span>스탠드·펜던트</span>
              <b>{f.lampsOn ? '켜짐' : '꺼짐'}</b>
            </button>
            <button className={'toggle-pill' + (f.ceilingLights ? ' on' : '')} onClick={() => mutateVersion((vv) => (vv.finishes.ceilingLights = !vv.finishes.ceilingLights))}>
              <span>천장등</span>
              <b>{f.ceilingLights ? '켜짐' : '꺼짐'}</b>
            </button>
          </div>
        </div>
      )}</Presence>
    </div>
  );
}

// ------------------------------------------------------------------ compact bottom-right camera bar
function CameraBar({ isMobile }: { isMobile: boolean }) {
  const view = useStore((s) => s.view);
  const project = useStore((s) => s.project)!;
  const setView = useStore((s) => s.setView);
  const mutate = useStore((s) => s.mutate);
  const capture = useScene((s) => s.captureView);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const close = () => { setOpen(false); setName(null); };
  useOutsideClose(open, barRef, close);
  const go = (p: 'iso' | 'window' | 'entry' | 'desk') => {
    close();
    if (p !== 'iso' && view !== '3d') setView('3d');
    requestCamera(p);
  };
  const saved = project.cameraViews ?? [];
  const { openings } = project.plan;
  const hasDesk = activeVersion(project)?.items.some((i) => !i.hidden && getProduct(i.productId, project)?.ergo === 'desk');
  const save = () => {
    if (!capture || !name?.trim()) return;
    const pose = capture();
    if (pose.view !== view) return;
    const bookmark = { ...pose, id: uid('cam'), name: name.trim() };
    mutate((p) => { (p.cameraViews ??= []).push(bookmark); });
    setName(null);
    useStore.getState().notify('시점을 저장했어요');
  };
  return (
    <div className={'camera-bar' + (open ? ' pop-open' : '')} ref={barRef} role="toolbar" aria-label="카메라">
      <button onClick={() => requestCamera('zoom', { f: 1.25 })} aria-label="축소" data-tip="축소 (−)"><Minus /></button>
      <button onClick={() => requestCamera('zoom', { f: 0.8 })} aria-label="확대" data-tip="확대 (+)"><Plus /></button>
      <button className={open ? 'on' : ''} onClick={() => open ? close() : setOpen(true)} aria-expanded={open} aria-label="시점" data-tip="시점 선택 및 저장">
        <svg className="compass" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" opacity=".55" />
          <path d="M12 3L16 13L12 11.5L8 13Z" fill="currentColor" />
          <path d="M12 21L8 12L12 13.5L16 12Z" fill="currentColor" opacity=".35" />
        </svg>
        {!isMobile && '시점'}<ChevronDown className="chevron" />
      </button>
      <button onClick={() => go('iso')} aria-label="전체 보기" data-tip="전체 보기 (0)"><Maximize /></button>
      <Presence>{open && (
        <div className="hud-popover hud-popover-right camera-menu">
          <div className="popover-list">
            {view !== '2d' && <>
              <button className="popover-item" onClick={() => { close(); setView(view === 'top' ? '3d' : 'top'); }}>{view === 'top' ? '입체 보기' : '수직 보기'}</button>
              <button className="popover-item" disabled={!openings.some((o) => o.type === 'window' || o.type === 'balcony')} data-reason="창문이나 발코니가 없어요" onClick={() => go('window')}>창가</button>
              <button className="popover-item" disabled={!openings.some((o) => o.isEntry)} data-reason="현관문이 지정되지 않았어요" onClick={() => go('entry')}>현관</button>
              <button className="popover-item" disabled={!hasDesk} data-reason="배치된 책상이 없어요" onClick={() => go('desk')}>책상</button>
            </>}
            <button className="popover-item" onClick={() => go('iso')} data-tip="카메라 초기화 (0)"><RotateCcw />카메라 초기화</button>
            {name === null
              ? <button className="popover-item" disabled={!capture} data-reason="카메라를 준비하고 있어요" onClick={() => setName(`시점 ${saved.length + 1}`)}><Bookmark />현재 시점 저장</button>
              : <form className="bookmark-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
                  <input autoFocus aria-label="시점 이름" value={name} maxLength={40} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
                  <button type="submit" disabled={!name.trim()} data-reason="이름을 입력하세요">저장</button>
                </form>}
            {saved.map((item) => (
              <div className="bookmark-row" key={item.id}>
                <button className="popover-item" data-tip={item.name} onClick={() => {
                  close();
                  setView(item.view);
                  requestCamera('saved', { pose: item });
                }}>
                  <span>{item.view === 'top' ? '수직' : item.view.toUpperCase()}</span><b>{item.name}</b>
                </button>
                <button className="icon-xs" aria-label={item.name + ' 시점 삭제'} onClick={() => mutate((p) => {
                  p.cameraViews = p.cameraViews?.filter((c) => c.id !== item.id);
                })}><Trash2 /></button>
              </div>
            ))}
          </div>
        </div>
      )}</Presence>
    </div>
  );
}

function PlaceHint({ isMobile }: { isMobile: boolean }) {
  const placing = useStore((s) => s.placing);
  const placingPerson = useStore((s) => s.placingPerson);
  const measure = useStore((s) => s.measure);
  const measures = useScene((s) => s.measures);
  const measureStart = useScene((s) => s.measureStart);
  const stackOn = useScene((s) => s.stackOn);
  const ghost = useScene((s) => s.ghost);
  const dragging = useScene((s) => s.dragging);
  const project = useStore((s) => s.project)!;
  if (!placing && !placingPerson && !measure) {
    // dragging a piece onto a desk / cabinet
    if (!dragging || !stackOn) return null;
    return (
      <div className="place-hint">
        <Crosshair size={13} />
        <span>{isMobile ? `${stackOn} 위에 올림` : `${stackOn} 위에 올림 · S로 높이 유지`}</span>
      </div>
    );
  }
  const name = placing ? getProduct(placing.productId, project)?.name : '';
  return (
    <div className="place-hint" data-invalid={!!ghost && !ghost.valid}>
      <Crosshair size={13} />
      <span>
        {placing && (ghost
          ? `${Math.round(ghost.rot)}° · ${ghost.reason ?? (stackOn ? stackOn + ' 위' : '배치 가능')}${isMobile ? '' : ' · R 회전'}`
          : `${name} · ${isMobile ? '놓을 곳을 탭하세요' : '위치를 선택하세요 · Shift 연속 배치'}`)}
        {placingPerson && (isMobile ? '사람을 세울 곳을 탭하세요' : '사람을 세울 곳을 클릭')}
        {measure &&
          (isMobile
            ? measureStart
              ? '끝 지점을 탭해 거리 측정'
              : '시작 지점을 탭해 거리 측정'
            : '두 점을 클릭해 거리 측정')}
      </span>
      <span className="place-hint-acts">
        {measure && measures.length > 0 && <button onClick={() => useScene.getState().set({ measures: [] })}>지우기</button>}
        <button
          onClick={() => {
            useStore.getState().cancelPlacing();
            useStore.setState({ measure: false });
            useScene.getState().set({ measureStart: null, measureHover: null });
          }}
        >
          {isMobile ? '완료' : '취소 (Esc)'}
        </button>
      </span>
    </div>
  );
}

function HeatLegend() {
  const on = useStore((s) => s.show.heatmap);
  const view = useStore((s) => s.view);
  const leftOpen = useStore((s) => s.leftOpen);
  const project = useStore((s) => s.project)!;
  if (!on || !(view === '3d' || view === 'top')) return null;
  const prof = project.profiles.find((p) => p.id === project.activeProfileId) ?? project.profiles[0];
  const id = ideals(prof.height, prof.shoulder);
  return (
    <div className={'stage-legend' + (leftOpen ? ' shifted' : '')}>
      <span className="legend-dot" style={{ background: '#e5484d' }} /> 통과 불가 (&lt;{Math.round(id.passMin)}cm)
      <span className="legend-dot" style={{ background: '#f08c00' }} /> 좁음 (&lt;75cm)
      <span className="legend-dot" style={{ background: '#e0b100' }} /> 1인 통행 (&lt;90cm)
      <span className="legend-dot" style={{ background: '#30a46c' }} /> 여유
      <span className="legend-dot" style={{ background: '#7c4dff' }} /> 도달 불가
    </div>
  );
}

function PovHud({ isMobile }: { isMobile: boolean }) {
  const project = useStore((s) => s.project)!;
  const setView = useStore((s) => s.setView);
  const pose = useScene((s) => s.walkPose);
  const eye = useScene((s) => s.walkEye);
  const prof = project.profiles.find((p) => p.id === project.activeProfileId) ?? project.profiles[0];
  const a = anthro(prof.height, prof.shoulder);
  const set = useScene.getState().set;
  return (
    <div className="pov-hud">
      <div className="pov-hud-title">
        <Eye size={14} />
        <span>
          1인칭 눈높이 · {prof.height}cm ({pose === 'sit' ? '착석' : pose === 'lie' ? '와식' : '보행'} {Math.round(eye ?? a.eyeH)}cm)
        </span>
      </div>
      <div className="pov-hud-sub">
        {isMobile ? '조이스틱 이동 · 화면 드래그 둘러보기 · 소파/침대 탭' : '드래그 둘러보기 · 바닥 클릭 이동 · 소파/침대 클릭 앉기·눕기 · WASD'}
      </div>
      <div className="pov-hud-btns">
        <button className={pose === 'stand' ? 'on' : ''} onClick={() => set({ walkPose: 'stand' })}>
          {isMobile ? '서기' : '서서 걷기'}
        </button>
        <button className={pose === 'sit' ? 'on' : ''} onClick={() => set({ walkPose: 'sit', walkSurface: 45, walkTarget: null })}>
          {isMobile ? '앉기' : '앉은 눈높이'}
        </button>
        <button className={pose === 'lie' ? 'on' : ''} onClick={() => set({ walkPose: 'lie', walkSurface: 42, walkTarget: null })}>
          {isMobile ? '눕기' : '누운 눈높이'}
        </button>
        <button className="exit-pov" onClick={() => setView(useStore.getState().walkReturn)}>
          {isMobile ? '나가기' : '나가기 (Esc)'}
        </button>
      </div>
    </div>
  );
}

function ShotModal() {
  const [shot, setShot] = useState<{ full: string; version: string } | null>(null);
  useEffect(() => {
    const f = (e: Event) => setShot((e as CustomEvent).detail);
    window.addEventListener('2ndhome:shot', f);
    return () => window.removeEventListener('2ndhome:shot', f);
  }, []);
  return (
    <Presence>{shot && <Modal
      title="3D 이미지 캡처"
      sub="현재 버전 썸네일에도 함께 반영했어요"
      onClose={() => setShot(null)}
      size="lg"
      foot={
        <button className="btn-primary" onClick={() => void download(`2ndhome-${shot.version}.png`, dataUrlToBlob(shot.full))}>
          PNG 저장
        </button>
      }
    >
      <img src={shot.full} alt="" style={{ width: '100%', borderRadius: 8, display: 'block' }} />
    </Modal>}</Presence>
  );
}

function Help({ onClose, isMobile }: { onClose: () => void; isMobile: boolean }) {
  const touchGuide: [string, string][] = [
    ['카탈로그 손잡이', '원하는 곳으로 가구를 끌어 놓기'],
    ['가구 1번 탭 → 드래그', '선택 후 이동 · 파란 회전 원으로 각도 조절'],
    ['한 손가락 드래그', '3D 시점 회전 · 2D 평면 이동 (미선택 가구는 건드리지 않음)'],
    ['두 손가락 핀치', '3D / 2D 확대·축소 및 화면 이동'],
    ['선택 바 「미세」 버튼', '1·5·10cm 이동, ±15° 회전, 높이 ±5cm, 벽 밀착, 스냅 전환'],
    ['1인칭 모드', '왼쪽 조이스틱으로 이동 · 화면 드래그로 둘러보기 · 바닥/소파/침대 탭'],
    ['하단 시트 상단 바', '위·아래로 끌어 크기 조절(반/전체) 또는 닫기'],
  ];
  const shortcuts: [string, string][] = [
    ['카탈로그 클릭 / 드래그', '자동 배치 / 직접 배치 · R 회전 · Esc 취소'],
    ['드래그 / 파란 고리', '이동 / 회전 · S를 누르면 스냅 해제'],
    ['Option (Alt) + 드래그', '가구 복제 후 이동'],
    ['Shift + 클릭 / 빈 곳 드래그', '다중 선택 / 영역 선택'],
    ['Shift + 가구 드래그', '한 축으로 이동'],
    ['F / 더블클릭', '선택에 초점 · 빈 곳은 전체 보기'],
    ['Space + 드래그', '화면 이동'],
    ['책상·수납장 위로 끌기', '책상을 옮기면 위의 물건도 함께 이동 · S로 높이 유지'],
    ['빈 곳 드래그 / 오른쪽 드래그', '3D 카메라 회전 · 평행 이동'],
    ['1인칭 바닥·가구 클릭', '바닥으로 걸어가기 · 소파/침대 앉기·눕기'],
    ['R / Shift+R', '선택·배치 가구 90° 회전'],
    ['Q / E', '선택 가구 15° 미세 회전'],
    ['화살표 / Shift+화살표', '1cm / 10cm 이동'],
    ['PgUp / PgDn', '바닥에서 띄우기 높이 ±5cm'],
    ['Cmd+D / Delete', '복제 / 삭제'],
    ['H / L', '숨기기 / 고정 전환'],
    ['1 / 2 / 3 / 4', '3D / 2D 평면 / 1인칭 / 무드보드'],
    ['Tab / [ / ]', '집중 모드(캔버스를 누른 뒤) / 왼쪽 패널 / 오른쪽 패널'],
    ['V / M / A', '선택 / 줄자 / 아바타 표시'],
    ['+ / − / 0', '확대 / 축소 / 전체 보기'],
    ['Cmd+Z / Cmd+Shift+Z', '되돌리기 / 다시 실행'],
    ['Esc', '선택·배치·줄자·1인칭 해제'],
  ];
  const primary = isMobile ? touchGuide : shortcuts;
  const secondary = isMobile ? shortcuts : touchGuide;
  return (
    <Modal title="조작 가이드 및 단축키" sub="2ndhome Studio" onClose={onClose}>
      <div className="insp-label" style={{ marginBottom: 6 }}>
        {isMobile ? '터치 · 모바일 조작' : '마우스 · 키보드 단축키'}
      </div>
      <div className="shortcut-list">
        {primary.map(([k, desc]) => (
          <div key={k} className="shortcut-row">
            <kbd className="mono">{k}</kbd>
            <span>{desc}</span>
          </div>
        ))}
      </div>
      <div className="insp-label" style={{ marginTop: 16, marginBottom: 6 }}>
        {isMobile ? '키보드 단축키 (데스크톱)' : '터치 · 모바일 조작'}
      </div>
      <div className="shortcut-list">
        {secondary.map(([k, desc]) => (
          <div key={k} className="shortcut-row">
            <kbd className="mono">{k}</kbd>
            <span>{desc}</span>
          </div>
        ))}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ keyboard
function useKeys(planEditActive: boolean) {
  const planEditRef = useRef(planEditActive);
  planEditRef.current = planEditActive;

  useEffect(() => {
    // Track the way focus was entered. Browsers switch :focus-visible on the Tab keydown itself.
    let keyboardNavigation = false;
    // Tab toggles focus mode only right after working on the canvas; otherwise it moves focus as usual.
    let canvasActive = false;
    let endKeyEdit: ((cancel?: boolean) => void) | undefined;
    const end = (cancel = false) => { endKeyEdit?.(cancel); endKeyEdit = undefined; };
    const pan = (active: boolean) => {
      held.pan = active;
      document.querySelector('.studio-root')?.classList.toggle('hold-pan', active);
    };
    const release = (e: KeyboardEvent) => {
      if (e.code === 'KeyS') { held.free = false; refreshPlacement(); }
      if (e.code === 'Space') pan(false);
      if (e.code.startsWith('Arrow') || e.code.startsWith('Page')) end();
    };
    const reset = () => { held.free = false; pan(false); end(); };
    const pointer = (e: PointerEvent) => {
      keyboardNavigation = false;
      canvasActive = !!(e.target as Element | null)?.closest?.('.drawing canvas, .drawing .plan-stage > svg');
      end();
    };
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === 'Tab' && (e.shiftKey || t?.closest('input,textarea,select,[contenteditable],[role="dialog"],.popover-menu')))
        keyboardNavigation = true;
      if (e.defaultPrevented || e.isComposing || t?.closest('input,textarea,select,[contenteditable]') ||
          document.querySelector('[role="dialog"]:not([inert] *)')) return;
      const s = useStore.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (useScene.getState().menu) return;
      if (s.view !== 'walk' && s.view !== 'mood' && !mod) {
        if (e.code === 'KeyS') { held.free = true; if (!e.repeat) refreshPlacement(); return; }
        if (e.code === 'Space' && !keyboardNavigation) { e.preventDefault(); pan(true); return; }
      }
      if (e.key === 'Escape' && endKeyEdit) { end(true); return; }
      if (useScene.getState().dragging) return;
      if (mod && e.code === 'KeyA' && !planEditRef.current && s.view !== 'mood' && s.view !== 'walk') {
        e.preventDefault();
        s.select(activeVersion(s.project)!.items.filter((it) => !it.hidden).map((it) => it.id));
        return;
      }
      if (mod && e.code === 'KeyS') { e.preventDefault(); void s.syncNow(); return; }
      if (e.key === 'Tab' && !e.shiftKey && !mod && !e.altKey && s.view !== 'mood' && !e.repeat &&
          (s.focusMode || (canvasActive && !t.closest('a,button,[tabindex],summary')))) {
        e.preventDefault();
        useStore.setState({ focusMode: !s.focusMode });
        return;
      }
      if (e.key === 'Tab') { canvasActive = false; keyboardNavigation = true; }
      if (e.key === 'Escape' && s.focusMode) { useStore.setState({ focusMode: false }); return; }
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        s.redo();
        return;
      }
      if (!mod && !e.altKey && ['1','2','3','4'].includes(e.key)) {
        return s.setView((['3d', '2d', 'walk', 'mood'] as const)[Number(e.key) - 1]);
      }
      if (s.view === 'mood') return;
      if (e.key === 'Escape') {
        if (s.placing || s.placingPerson || s.measure) switchTool();
        else if (s.view === 'walk') s.setView(s.walkReturn);
        else if (!planEditRef.current) s.select([]);
        useScene.getState().set({ ghost: null, guides: [], measureStart: null, walkTarget: null });
        return;
      }
      if (s.view !== 'walk' && !mod && !e.altKey) {
        if (!isTouchOnlyDevice() && window.innerWidth > 760) {
          if (e.code === 'BracketLeft') return useStore.setState({ leftOpen: !s.leftOpen });
          if (e.code === 'BracketRight') return useStore.setState({ rightOpen: !s.rightOpen });
        }
        if (!planEditRef.current) {
          if (e.code === 'KeyM' && s.view !== '2d') return switchTool(!s.measure);
          if (e.code === 'KeyV') return switchTool();
          if (e.code === 'KeyA' && s.view !== '2d' && s.project) {
            if (!mainAvatar(s.project, activeVersion(s.project)!)) return updateAvatar({});
            return s.setShow({ people: !s.show.people });
          }
        }
        if (e.key === '0') return requestCamera('iso');
        if (e.key === '+' || e.key === '=') return requestCamera('zoom', { f: 0.8 });
        if (e.key === '-') return requestCamera('zoom', { f: 1.25 });
      }
      if (mod && e.code !== 'KeyD') return;
      if (s.placing && e.code === 'KeyR') {
        e.preventDefault();
        refreshPlacement(e.shiftKey ? 90 : -90);
        return;
      }
      if (planEditRef.current || s.placing || s.placingPerson || s.measure) return;
      const sel = s.selection;
      if (!sel.length || s.view === 'walk') return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        s.removeSelected();
        return;
      }
      if (mod && e.code === 'KeyD') {
        e.preventDefault();
        s.duplicateSelected();
        return;
      }
      const v = activeVersion(s.project)!;
      const movable = sel.filter((id) => !v.items.find((i) => i.id === id)?.locked);
      if (e.code === 'KeyL') return s.toggleLock();
      if (e.code === 'KeyH') return s.hideSelected();
      if (e.code === 'KeyF') return focusSelection();
      if (!movable.length) return;
      if (e.code === 'KeyR') return s.rotateSelected(e.shiftKey ? 90 : -90);
      if (e.code === 'KeyQ') return s.rotateSelected(s.snap.angle || 15);
      if (e.code === 'KeyE') return s.rotateSelected(-(s.snap.angle || 15));
      if (e.code.startsWith('Arrow') || e.code.startsWith('Page')) endKeyEdit ??= s.beginEdit();
      if (e.key === 'PageUp' || e.key === 'PageDown') {
        e.preventDefault();
        return s.updateItems(movable, (it) => (it.y = Math.max(0, it.y + (e.key === 'PageUp' ? 5 : -5))));
      }
      const d = e.shiftKey ? 10 : 1;
      const m = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
      if (m) {
        e.preventDefault();
        s.updateItems(movable, (it) => {
          it.x += m[0];
          it.z += m[1];
        });
      }
    };
    window.addEventListener('pointerdown', pointer, true);
    window.addEventListener('keydown', k);
    window.addEventListener('keyup', release);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('pointerdown', pointer, true);
      window.removeEventListener('keydown', k);
      window.removeEventListener('keyup', release);
      window.removeEventListener('blur', reset);
      reset();
    };
  }, []);
}

export { useMemo };
