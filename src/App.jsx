import { useCallback, useEffect, useRef, useState } from 'react';
import { ModelViewer } from './viewer.js';
import {
  cancelJob, createUpload, fileUrl, fileUrlFresh, getArtifacts, getHealth, getJobFiles, getLodManifest, getViews, hasFile, listJobs, lodUrl,
  completionUrl, getAccount, getCompletion, getGpu, startCompletion, startMultiReconstruction, startReconstruction, uploadVideo, watchJob, watchTask, getUpload,
} from './api.js';
import { TurntablePlayer } from './TurntablePlayer.jsx';
import { EnhancementDrawer } from './components/EnhancementDrawer.jsx';
import { REPAIR_DEFAULTS } from './components/MeshRepairPanel.jsx';
import { AccountDialog } from './components/AccountDialog.jsx';
import { GpuDialog } from './components/GpuDialog.jsx';
import { DroneViews } from './components/DroneViews.jsx';
import { BuildProgress } from './components/BuildProgress.jsx';
import { Library } from './components/Library.jsx';
import { NewModel } from './components/NewModel.jsx';
import { TopBar } from './components/TopBar.jsx';
import { DRAWERS, ViewerTools } from './components/ViewerTools.jsx';
import { formatBytes } from './components/ui.jsx';
import { NAV_MODES } from './options.js';
import { useFullscreen } from './useFullscreen.js';
import { useTheme } from './theme.js';

export default function App() {
  const canvasRef = useRef(null);
  const viewerRef = useRef(null);
  const unwatchRef = useRef(null);
  const fullscreen = useFullscreen(viewerRef);

  const [health, setHealth] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [jobsRead, setJobsRead] = useState(false);
  const [file, setFile] = useState(null);
  const [inputMode, setInputMode] = useState('single');
  const [session, setSession] = useState(null);
  const [pendingUploads, setPendingUploads] = useState(0);
  const [drawer, setDrawer] = useState(null);
  const [lod, setLod] = useState(null);
  const [modelVersion, setModelVersion] = useState(0);
  const [viewer, setViewer] = useState(null);
  const [downloads, setDownloads] = useState(null);
  const [views, setViews] = useState(null);
  const loadSequence = useRef(0);
  const [screen, setScreen] = useState('library');
  const [theme, toggleTheme] = useTheme();
  // Which window is open over the app: 'gpu', 'account' or none.
  const [dialog, setDialog] = useState(null);
  const [gpu, setGpu] = useState(null);
  const [account, setAccount] = useState({ open: false });
  // Files dropped before the multi-video list was on screen.
  const [incoming, setIncoming] = useState(null);
  // Share of a clip staged because the window cannot play its format, or null.
  const [preparing, setPreparing] = useState(null);
  const [job, setJob] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // Which view the scene area shows. The turntable is a flat MP4 and needs no
  // GPU, so it is the fallback when WebGL is unavailable as well as the
  // quickest way to judge a finished model.
  const [sceneView, setSceneView] = useState('viewer');
  const [log, setLog] = useState([]);
  const [noteHidden, setNoteHidden] = useState(() => new Set());
  const [loadPct, setLoadPct] = useState(null);
  const [sceneInfo, setSceneInfo] = useState(null);
  const [measureText, setMeasureText] = useState('');
  const [navHint, setNavHint] = useState(NAV_MODES[0].hint);

  const [options, setOptions] = useState({
    quality: 'Balanced',
    altitude: 82,
    capture: 'drone',
    // Where the operator clicked, when only one thing is wanted.
    pick: null,
    onlyOne: false,
    // Filmed from one side only: the AI estimates the rest.
    oneSide: false,
    // 'here', or 'remote' for the rented PC.
    runOn: 'here',
    subjectHeight: '',
    frames: '',
    threads: '',
    splat: false,
    dsm: false,
    matching: 'auto',
    separateComponents: true,
    // Optional stages. Repair is opt-in; the original model is kept either way.
    confidence: true,
    lod: true,
    repair: false,
    repairSettings: { ...REPAIR_DEFAULTS },
    completion: true,
    // AI surface where the video shows something the measurement missed. A choice.
    aiFill: false,
  });

  const [display, setDisplay] = useState({
    nav: 'orbit',
    measure: 'off',
    shading: 'authored',
    layers: { mesh: true, splat: false, points: false, grid: true },
  });

  // The filled model: whether this job has one, and whether it is on screen.
  const [fill, setFill] = useState({ id: null, ready: false, shown: false, progress: null, ai: false });
  const showFilledRef = useRef(true);
  const fillWatchRef = useRef(null);
  const shownJobRef = useRef(null);
  shownJobRef.current = job;
  useEffect(() => {
    fillWatchRef.current?.();
    setFill({ id: null, ready: false, shown: false, progress: null, ai: false });
  }, [job?.id]);

  const pushLog = useCallback((text, kind = 'info') => {
    setLog((prev) => [...prev.slice(-400), { text, kind, at: Date.now() }]);
  }, []);

  // --- Viewer bootstrap ----------------------------------------------------
  useEffect(() => {
    if (!canvasRef.current || viewerRef.current) return;
    const viewer = new ModelViewer(canvasRef.current);
    viewerRef.current = viewer;
    setViewer(viewer);
    viewer.onLodState = setLod;
    viewer.onModelShown = () => setModelVersion((v) => v + 1);
    viewer.onProgress = (pct, loaded, total) => {
      setLoadPct({ pct: Math.round(pct * 100), loaded, total });
    };
    viewer.onMeasure = ({ message }) => setMeasureText(message || '');
    viewer.onNavChange = ({ mode, speed }) => {
      const found = NAV_MODES.find((m) => m.id === mode);
      setDisplay((d) => (d.nav === mode ? d : { ...d, nav: mode }));
      setNavHint(`${found?.hint || ''} · speed ${speed.toFixed(2)}`);
    };
    return () => { viewer.clearModel(); };
  }, []);

  // Keep the canvas sized to its container, not just the window.
  useEffect(() => {
    if (!canvasRef.current) return undefined;
    const observer = new ResizeObserver(() => viewerRef.current?.resize());
    observer.observe(canvasRef.current.parentElement);
    return () => observer.disconnect();
  }, []);

  useEffect(() => { viewerRef.current?.setTheme(theme); }, [theme, viewer]);
  useEffect(() => { viewerRef.current?.setLayers(display.layers); }, [display.layers]);
  useEffect(() => { viewerRef.current?.setShading(display.shading); }, [display.shading]);
  useEffect(() => { viewerRef.current?.setMeasureMode(display.measure); }, [display.measure]);

  // --- Server state --------------------------------------------------------
  const refreshJobs = useCallback(async () => {
    try { setJobs(await listJobs()); } catch { /* the library is not critical */ }
    setJobsRead(true);
  }, []);

  useEffect(() => {
    getHealth().then(setHealth).catch(() => setHealth({ offline: true }));
    refreshJobs();
    getGpu().then(setGpu).catch(() => {});
    getAccount().then(setAccount).catch(() => {});
  }, [refreshJobs]);

  const changeGpu = useCallback((part) => {
    setGpu((g) => ({ ...g, ...part }));
    if ('use' in part) setOptions((o) => ({ ...o, runOn: part.use ? 'remote' : 'here' }));
  }, []);

  // --- Loading results into the viewer -------------------------------------
  const loadResult = useCallback(async (target, { keepCamera = false } = {}) => {
    const viewer = viewerRef.current;
    if (!viewer || !target?.id) return;
    const sequence = ++loadSequence.current;
    const current = () => sequence === loadSequence.current;
    const camera = keepCamera ? viewer.cameraState() : null;
    setLoadPct({ pct: 0, loaded: 0, total: 0 });
    try {
      viewer.clearModel({ keepMeasure: keepCamera });
      if (!keepCamera) { viewer.setViews(null); setViews(null); }
      viewer.scaleReliable = target.metrics
        ? (target.metrics.scaleReliable ?? ['flight-altitude', 'subject-height', 'satellite'].includes(target.metrics.scaleSource))
        : true;
      // Older jobs, and jobs still running, may have no derived products at all.
      const artifacts = await getArtifacts(target.id).catch(() => null);
      let hasTexture = false;
      let hasVertexColor = false;
      let levels = false;
      const completion = artifacts?.artifacts.completion;
      let filled = false;
      if (completion?.current && showFilledRef.current) {
        try {
          const loaded = await viewer.loadModelData(completionUrl(target.id, completion.createdAt), { quiet: false });
          if (!current()) { viewer.disposeObject(loaded.model); return; }
          viewer.closeLod();
          loaded.model.userData.completed = true;
          viewer.showModel(loaded.model, { fit: true });
          ({ hasTexture, hasVertexColor } = loaded);
          filled = true;
          pushLog('Loaded with unseen sides filled in. Those parts are estimates: measure on the original.', 'ok');
        } catch (fillError) {
          if (!current()) return;
          pushLog(`Filled model unavailable (${fillError.message}); loading the reconstruction`, 'warn');
        }
      }
      if (!current()) return;
      setFill((f) => ({ ...f, id: target.id, ready: Boolean(completion?.current), shown: filled }));
      if (completion?.current) getCompletion(target.id).then((report) => { if (current()) setFill((f) => ({ ...f, ai: Boolean(report.ai?.used) })); }).catch(() => {});
      if (!filled && artifacts?.artifacts.lod.current) {
        try {
          const manifest = await getLodManifest(target.id);
          if (!current()) return;
          await viewer.openLod(manifest, (level) => lodUrl(target.id, level.level, manifest.generatedAt));
          // A newer load owns the viewer now; leave its session alone.
          if (!current()) return;
          levels = viewer.lod?.current != null;
          hasTexture = manifest.levels[0].textureCount > 0;
          hasVertexColor = !hasTexture;
          if (levels) pushLog(`Loaded progressively: ${manifest.levels.length} levels of detail`, 'ok');
          else viewer.closeLod();
        } catch (lodError) {
          if (!current()) return;
          viewer.closeLod();
          pushLog(`Levels of detail unavailable (${lodError.message}); loading the full model`, 'warn');
        }
      }
      if (!levels && !filled) {
        const url = artifacts?.activeModel === 'repaired'
          ? fileUrlFresh(target.id, 'repaired', artifacts.artifacts.repair.createdAt)
          : fileUrlFresh(target.id, 'glb', artifacts?.artifacts.repair.createdAt || target.id);
        const loaded = await viewer.loadModelData(url, { quiet: false });
        if (!current()) { viewer.disposeObject(loaded.model); return; }
        viewer.showModel(loaded.model, { fit: true });
        ({ hasTexture, hasVertexColor } = loaded);
        pushLog(hasTexture
          ? 'Loaded textured 3D mesh (photographic atlas)'
          : 'Loaded vertex-coloured 3D mesh (no texture atlas in this build)', 'ok');
      }
      if (!current()) return;
      if (camera) viewer.restoreCamera(camera);
      // Open from where the drone actually looked, on the area it filmed.
      const found = await getViews(target.id).catch(() => null);
      if (!current()) return;
      setViews(found ? { id: target.id, ...found } : null);
      viewer.setViews(found, { jump: !keepCamera });
      if (found && !keepCamera) viewer.setFocusClip(true);
      const info = {
        textured: hasTexture,
        vertexColoured: hasVertexColor && !hasTexture,
        splat: false,
        cloud: false,
      };

      // The splat is large, so it is downloaded only when asked for.
      info.splat = await hasFile(target.id, 'splat');
      setDisplay((d) => ({ ...d, layers: { ...d.layers, mesh: true, splat: false } }));

      if (current()) setSceneInfo(info);
    } catch (loadError) {
      if (!current()) return;
      pushLog(`Could not load the model: ${loadError.message}`, 'error');
      setError(`Could not load the model: ${loadError.message}`);
    } finally {
      if (current()) setLoadPct(null);
    }
  }, [pushLog]);

  /**
   * Show or hide the estimated sides, generating them the first time. With `ai`
   * given they are made again, with or without the AI.
   */
  const toggleFill = useCallback(async (ai = null) => {
    const id = job?.id;
    if (!id || fill.progress != null) return;
    if (fill.ready && ai === null) {
      showFilledRef.current = !fill.shown;
      loadResult(job, { keepCamera: true });
      return;
    }
    try {
      const { task } = await startCompletion(id, { ai: ai === true });
      setFill((f) => ({ ...f, progress: task.progress || 0 }));
      fillWatchRef.current?.();
      fillWatchRef.current = watchTask(id, (next) => {
        const active = next && (next.status === 'queued' || next.status === 'running');
        setFill((f) => ({ ...f, progress: active ? next.progress : null }));
        if (active) return;
        if (next?.status === 'complete') {
          pushLog(next.summary || 'Unseen sides filled', 'ok');
          showFilledRef.current = true;
          // Another job may have been opened while this one was being filled.
          if (shownJobRef.current?.id === id) loadResult(shownJobRef.current, { keepCamera: true });
        } else if (next?.error) pushLog(`Could not fill the unseen sides: ${next.error}`, 'error');
      });
    } catch (fillError) {
      pushLog(`Could not fill the unseen sides: ${fillError.message}`, 'error');
    }
  }, [job, fill, loadResult, pushLog]);
  const aiAvailable = health?.aiFill === true;

  /** Switch between the mesh and the photoreal splat. */
  const toggleSplat = useCallback(async () => {
    const viewer = viewerRef.current;
    const id = job?.id;
    if (!viewer || !id) return;
    const on = !display.layers.splat;
    if (on && !viewer.splatView.splat) {
      setLoadPct({ pct: 0, loaded: 0, total: 0 });
      try {
        const { count, removed } = await viewer.loadSplat(fileUrl(id, 'splat'));
        pushLog(`Loaded Gaussian splat (${count.toLocaleString()} splats, ${removed.toLocaleString()} distant strays hidden). Measuring uses the mesh view.`, 'ok');
      } catch (splatError) {
        pushLog(`Could not show the splat: ${splatError.message}`, 'error');
        return;
      } finally {
        setLoadPct(null);
      }
    }
    setDisplay((d) => ({ ...d, measure: on ? 'off' : d.measure, layers: { ...d.layers, splat: on, mesh: true } }));
  }, [job?.id, display.layers.splat, pushLog]);

  const loadCloud = useCallback(async () => {
    const viewer = viewerRef.current;
    const id = job?.id;
    if (!viewer || !id) return;
    try {
      setLoadPct({ pct: 0, loaded: 0, total: 0 });
      const { count } = await viewer.loadPointCloud(fileUrl(id, 'cloud'));
      pushLog(`Loaded dense point cloud (${count.toLocaleString()} points)`, 'ok');
      setSceneInfo((prev) => ({ ...(prev || {}), cloud: true }));
      setDisplay((prev) => ({ ...prev, layers: { ...prev.layers, points: true } }));
    } catch (cloudError) {
      pushLog(`Could not load the point cloud: ${cloudError.message}`, 'error');
    } finally {
      setLoadPct(null);
    }
  }, [job?.id, pushLog]);

  // --- Running a job -------------------------------------------------------
  const enabledVideos = session?.videos?.filter((v) => v.settings.enabled).length || 0;
  const multi = inputMode === 'multi';
  const readiness = health?.readiness || null;
  // A missing engine or GPU is not a transient error: starting the run anyway
  // burns hours and ends in an engine crash the operator cannot read.
  const blocked = readiness && options.runOn !== 'remote' ? readiness.canReconstruct === false : false;
  const staged = !multi && preparing === 1 && session?.videos?.length === 1;
  const needsPick = options.oneSide && !options.pick;
  const hasInput = multi ? enabledVideos > 0 && pendingUploads === 0 : Boolean(file);
  const canStart = hasInput && !blocked && !needsPick && (preparing == null || preparing === 1);

  /** Hand a clip to the service first when this window cannot decode it. */
  const stageForPicking = useCallback(async () => {
    if (!file || preparing != null) return;
    setPreparing(0);
    try {
      const created = await createUpload({});
      await uploadVideo(created.id, file, { onProgress: (p) => setPreparing(Math.min(0.99, p)) }).promise;
      setSession(await getUpload(created.id, {}));
      setPreparing(1);
    } catch (stageError) {
      setPreparing(null);
      setError(`This video could not be read: ${stageError.message}`);
    }
  }, [file, preparing]);

  const start = useCallback(async () => {
    if (!canStart || busy) return;
    setBusy(true);
    setScreen('model');
    viewerRef.current?.clearModel();
    setJob(null);
    setError(null);
    setLog([]);
    setSceneInfo(null);
    pushLog(multi ? `Starting a reconstruction from ${enabledVideos} videos` : `Uploading ${file.name} (${formatBytes(file.size)})`);
    try {
      const enhance = {
        analysis: options.repair || options.confidence || options.lod,
        confidence: options.confidence,
        lod: options.lod,
        repair: options.repair,
        repairSettings: options.repairSettings,
        completion: (options.completion || options.aiFill) && options.capture === 'drone' && !options.pick,
        completionAi: options.aiFill && health?.aiFill !== false,
      };
      const { id } = multi || staged
        ? await startMultiReconstruction(session.id, { ...options, enhance })
        : await startReconstruction(file, { ...options, enhance });
      if (multi || staged) { setSession(null); setPreparing(null); setFile(null); }
      loadedForRef.current = null;
      pushLog(`Job ${id} accepted; reconstruction queued`, 'ok');
      unwatchRef.current?.();
      unwatchRef.current = watchJob(id, {
        onUpdate: (next) => setJob(next),
        // Every line the terminal prints, as the engines print it.
        onLog: (lines) => setLog((prev) => {
          const merged = prev.concat(lines.map((line) => ({
            text: line.message,
            kind: line.level === 'error' ? 'error'
              : line.level === 'warn' ? 'warn'
                : line.level === 'ok' ? 'ok'
                  : line.level === 'engine' ? 'engine' : 'info',
            at: line.at,
            seq: line.seq,
          })));
          // Bounded: a long run emits tens of thousands of lines and React
          // re-renders the whole list.
          return merged.length > 1200 ? merged.slice(merged.length - 1200) : merged;
        }),
        onDone: async (next) => {
          setJob(next);
          setBusy(false);
          pushLog('Reconstruction complete', 'ok');
          if (next.warning) pushLog(next.warning, 'warn');
          await refreshJobs();
          // Only load here if the early-release effect has not already done it.
          // Repair and LOD finish after the early release, so load again for them.
          const derived = await getArtifacts(next.id).catch(() => null);
          const changed = derived?.artifacts.lod.current || derived?.activeModel === 'repaired'
            || derived?.artifacts.completion?.current;
          if (loadedForRef.current !== next.id || changed) {
            const again = loadedForRef.current === next.id;
            loadedForRef.current = next.id;
            await loadResult(next, { keepCamera: again });
          }
        },
        onError: (next) => {
          setJob(next);
          setBusy(false);
          const message = next.error || 'Reconstruction failed';
          setError(message);
          pushLog(message, 'error');
        },
      });
    } catch (startError) {
      setBusy(false);
      setScreen('new');
      setError(startError.message);
      pushLog(startError.message, 'error');
      // Not signed in, or no plan: open the window where that is settled.
      if (startError.status === 402) { getAccount().then(setAccount).catch(() => {}); setDialog('account'); }
    }
  }, [canStart, multi, staged, enabledVideos, session, file, busy, options, pushLog, refreshJobs, loadResult]);

  const stop = useCallback(async () => {
    if (!job?.id) return;
    try {
      await cancelJob(job.id);
      pushLog('Cancellation requested; stopping the engine', 'warn');
    } catch (cancelError) {
      pushLog(`Could not cancel: ${cancelError.message}`, 'error');
    }
  }, [job?.id, pushLog]);

  useEffect(() => () => unwatchRef.current?.(), []);

  // Load the model the moment the pipeline says it exists, rather than waiting
  // for the whole job. Guarded by a ref so a re-render mid-run cannot restart
  // a multi-megabyte download.
  const loadedForRef = useRef(null);
  const modelAvailable = Boolean(job && (job.modelReady || job.status === 'complete' || job.result?.model));

  useEffect(() => {
    if (!modelAvailable || !job?.id) return;
    if (loadedForRef.current === job.id) return;
    loadedForRef.current = job.id;
    loadResult(job);
  }, [modelAvailable, job?.id, loadResult, job]);

  // Ctrl+Enter starts the run, matching the old console.
  useEffect(() => {
    const onKey = (event) => {
      if (screen === 'new' && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); start(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [start, screen]);

  const chooseNav = useCallback((id) => {
    const mode = NAV_MODES.find((m) => m.id === id);
    setDisplay((d) => ({ ...d, nav: id }));
    setNavHint(mode.hint);
    viewerRef.current?.setNavMode(id);
  }, []);

  // F toggles fullscreen and 1/2/3 pick the navigation mode. The keys matter in
  // fly and walk, where the mouse is captured and no button can be clicked.
  const toggleFullscreen = fullscreen.toggle;
  useEffect(() => {
    if (!modelAvailable) return undefined;
    const onKey = (event) => {
      if (screen !== 'model' || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target.matches?.('input:not([type="range"], [type="checkbox"]), textarea, select')) return;
      if (event.code === 'KeyF') { event.preventDefault(); toggleFullscreen(); return; }
      const mode = NAV_MODES[['Digit1', 'Digit2', 'Digit3'].indexOf(event.code)];
      if (mode && sceneView === 'viewer') { event.preventDefault(); chooseNav(mode.id); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modelAvailable, sceneView, toggleFullscreen, chooseNav, screen]);

  // Offer only the outputs that exist on disk.
  useEffect(() => {
    let stale = false;
    if (!modelAvailable || !job?.id) { setDownloads(null); return undefined; }
    getJobFiles(job.id).then((r) => { if (!stale) setDownloads(r.files); }).catch(() => { if (!stale) setDownloads(null); });
    return () => { stale = true; };
  }, [job?.id, job?.status, modelAvailable, modelVersion]);

  const reloadCurrent = useCallback(() => {
    if (job?.id) loadResult(job, { keepCamera: true });
  }, [job, loadResult]);

  const telemetry = job?.telemetry || health?.telemetry;

  const pickFile = useCallback((picked) => {
    setFile(picked);
    setPreparing(null);
    if (!multi) setSession(null);
    setOptions((o) => ({ ...o, pick: null }));
    setError(null);
  }, [multi]);

  const useSeveral = useCallback((files) => {
    setInputMode('multi');
    setSession(null);
    setPreparing(null);
    setFile(null);
    setOptions((o) => ({ ...o, pick: null }));
    setIncoming([...files]);
  }, []);

  const openJob = useCallback((entry) => {
    setScreen('model');
    setError(null);
    if (entry.status === 'processing' && job?.id === entry.id) return;
    if (loadedForRef.current === entry.id && job?.id === entry.id) return;
    loadedForRef.current = entry.id;
    setJob(entry);
    if (entry.status === 'complete') loadResult(entry);
  }, [job?.id, loadResult]);

  const showScreen = useCallback((next) => {
    setScreen(next);
    if (next === 'library') refreshJobs();
  }, [refreshJobs]);

  // The canvas stays mounted behind the other screens: it owns the WebGL
  // context and the loaded model, and both are slow to rebuild.
  // The sample is read-only. A shape the AI made from one picture has no
  // cameras, so nothing that compares it with the footage or the map applies.
  const drawers = job?.sample ? [] : job?.metrics?.aiEstimated ? ['optimize'] : DRAWERS.map(([id]) => id);
  const openDrawer = drawers.includes(drawer) ? drawer : null;
  const building = busy && !modelAvailable;
  const failed = job?.status === 'error' && !modelAvailable;
  return (
    <div className="h-full flex flex-col">
      <TopBar
        screen={screen} onScreen={showScreen} theme={theme} onTheme={toggleTheme}
        title={job?.fileName || (busy ? 'New model' : null)} building={busy ? Number(job?.progress) || 0 : null}
        hardware={health?.hardwareLabel} account={account} sharing={gpu?.share.on} onDialog={setDialog}
      />
      {dialog === 'gpu' && <GpuDialog gpu={gpu} onChange={changeGpu} onClose={() => setDialog(null)} />}
      {dialog === 'account' && <AccountDialog account={account} onChange={setAccount} onClose={() => setDialog(null)} />}
      {health?.offline && <p className="px-4 py-2 bg-danger-soft text-danger" role="alert">Skyforge's local service is not answering. Close the app and open it again.</p>}
      <div className="relative flex-1 min-h-0">
        {screen === 'library' && <div className="absolute inset-0 z-30 bg-canvas"><Library jobs={jobs} ready={jobsRead} onOpen={openJob} onNew={() => showScreen('new')} /></div>}
        {screen === 'new' && (
          <div className="absolute inset-0 z-30 bg-canvas">
            <NewModel
              options={options} setOptions={setOptions} file={file} onFile={pickFile} multi={multi} onMulti={useSeveral}
              session={session} onSession={setSession} onPending={setPendingUploads}
              incoming={incoming} onIncomingTaken={() => setIncoming(null)}
              health={health} readiness={readiness} blocked={blocked} canStart={canStart} busy={busy} error={error}
              gpu={gpu} onGpu={() => setDialog('gpu')}
              onStart={start} onUndecodable={stageForPicking} preparing={preparing}
            />
          </div>
        )}

        <div ref={fullscreen.ref} className="absolute inset-0 flex overflow-clip bg-canvas">
          <div className="relative min-h-0 min-w-0 flex-1">
            <canvas ref={canvasRef} className="scene-canvas" />

            {(building || failed) && <BuildProgress job={job} log={log} onClearLog={() => setLog([])} onCancel={stop} telemetry={telemetry} />}

            {modelAvailable && (
              <ViewerTools
                jobId={job.id} display={display} setDisplay={setDisplay} onNav={chooseNav} sceneInfo={sceneInfo}
                onSplat={toggleSplat} onCloud={loadCloud} fill={fill} onFill={() => toggleFill()} onAiFill={aiAvailable ? toggleFill : null} canFill={!busy && (fill.ready || job.metrics?.captureType === 'drone' || !job.metrics?.captureType)}
                drawers={drawers} drawer={openDrawer} onDrawer={setDrawer} sceneView={sceneView} onSceneView={setSceneView}
                fullscreen={fullscreen} downloads={downloads}
              />
            )}

            {/* The turntable covers the canvas instead of replacing it, so going
                back to the viewer is instant. */}
            {sceneView === 'turntable' && modelAvailable && (
              <div className="absolute inset-0 z-[5] bg-canvas pl-[88px]">
                <TurntablePlayer jobId={job?.id} hasVideo={Boolean(job?.result?.video)} onNotify={({ kind, message }) => setError(kind === 'error' ? message : null)} />
              </div>
            )}

            {modelAvailable && sceneView === 'viewer' && (
              <div className="absolute bottom-3 left-[88px] right-3 z-[6] flex flex-wrap items-end gap-2 pointer-events-none">
                {views && views.id === job?.id && <DroneViews key={views.id} viewer={viewer} views={views} />}
                <p className="kicker rounded-md bg-panel/85 px-2.5 py-1.5">{navHint}{fill.shown ? `. Estimated ${fill.ai ? 'sides and AI surface' : 'sides'} are shown` : ''}</p>
                {measureText && <p className="panel float ml-auto px-3.5 py-2 text-base font-semibold tabular-nums" role="status">{measureText}</p>}
              </div>
            )}

            {modelAvailable && (job.warning || error || busy) && sceneView === 'viewer' && (
              <div className="absolute top-3 left-[88px] z-[6] max-w-[520px] space-y-2">
                {busy && <p className="panel float px-3 py-2 text-[13px]" role="status">You can look around already. Still finishing: {job.stage}, {Math.round(job.progress)}%</p>}
                {error && <p className="panel float px-3 py-2 text-[13px] border-danger/40 bg-danger-soft text-danger" role="alert">{error}</p>}
                {job.warning && !noteHidden.has(job.id) && (
                  <div className="panel float px-3 py-2 text-[13px] flex gap-3 items-start">
                    <p>{job.warning}</p>
                    <button type="button" className="kicker cursor-pointer hover:text-ink shrink-0" onClick={() => setNoteHidden((s) => new Set(s).add(job.id))}>Hide</button>
                  </div>
                )}
              </div>
            )}

            {loadPct && (
              <div className="absolute inset-0 z-20 grid place-items-center bg-canvas/75 backdrop-blur-sm" role="status">
                <div className="w-64 text-center">
                  <p className="font-semibold mb-3">Opening the model</p>
                  <div className="h-2 rounded-full bg-line overflow-hidden"><div className="h-full bg-accent transition-[width]" style={{ width: `${loadPct.pct}%` }} /></div>
                  <p className="kicker mt-2">{formatBytes(loadPct.loaded)}{loadPct.total ? ` of ${formatBytes(loadPct.total)}` : ''}</p>
                </div>
              </div>
            )}
          </div>
          {openDrawer && modelAvailable && (
            <EnhancementDrawer
              tab={openDrawer} onClose={() => setDrawer(null)}
              job={job} viewer={viewer} lod={lod} modelVersion={modelVersion} onReload={reloadCurrent}
            />
          )}
        </div>
      </div>
    </div>
  );
}
