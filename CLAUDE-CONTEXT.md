# Skyforge — context pack for a fresh Claude chat

**Purpose.** Paste or upload this file at the start of a new Claude conversation so it
can help with this project without rediscovering everything. It records what the system
is, what has been *measured*, which decisions are already settled (and why re-opening
them wastes a session), and where the real open problems are.

**Status of this file:** written against commit `11eefed` (2026-11-28 19:05). If
`git log --oneline -1` shows something newer, treat the "Open problems" section as
possibly stale and ask Claude to re-verify before acting.

---

## 0. How to use this with Claude

Claude is most useful here when it is told what *not* to re-derive. This codebase has
already paid for several expensive measurements, and a fresh chat will otherwise
cheerfully re-suggest things that were tried and proven wrong.

**Opening prompt that works:**

> I'm working on Skyforge, a drone-video → textured 3D mesh pipeline. The attached
> CLAUDE-CONTEXT.md has the architecture, the measured timings and a list of settled
> decisions. Read the "Settled decisions" section before suggesting anything — those
> were measured, not guessed. My problem is: <describe>.

**Then give Claude, in this order:**

1. The symptom, concretely. "The model renders black on roofs" beats "texture is broken".
2. Which stage. The stage names are in §3; `runtime/<job>/pipeline.log` prints them.
3. The engine's own log, not just stdout. See §6.1 — this is the single most common
   way people (and Claude) misdiagnose this project.
4. What you already tried.

**Ask Claude to do this before proposing a fix:**

> Before changing anything, tell me which measurement would distinguish your
> hypothesis from the alternatives, and what result would prove you wrong.

That one line prevents most wasted effort here, because nearly every bug in this
pipeline has had at least two plausible causes and the obvious one was usually wrong.

---

## 1. What the project is

A single-pass photogrammetry pipeline. Input: one or more drone videos. Output: a
**textured 3D triangle mesh** (`model.glb`) as the headline product, plus a point cloud,
a 2.5D height model, a confidence map, LODs and a turntable MP4.

- Node.js ESM (v22.13.0), no TypeScript. Vite + vanilla JS frontend.
- Runs **locally on Windows 11** against bundled native engines. No cloud, no Python
  in the main path (one optional Python venv for Gaussian splatting).
- `server.mjs` is an HTTP + SSE API on **port 8787**; `reconstruct-cli.mjs` runs the
  same pipeline headless.

**Explicit product intent:** 3D-ness comes from **mesh geometry, building walls and
shading** — not from Gaussian splatting. Splatting exists as a side product only. Do not
propose splatting as the answer to "it looks flat".

---

## 2. Hardware and engines — read before suggesting any flag

Capabilities here are **build-specific**. The same tool name on another machine may
support different flags. Everything below was verified by running the binary.

| | |
|---|---|
| GPU | NVIDIA GeForce RTX 4060 **Laptop**, 8188 MiB, driver 617.42 |
| CPU | Intel i7-14700HX, 28 logical cores |
| RAM | 15.71 GB physical |
| COLMAP | `4.2.0` (commit be5e291, 2026-08-31, **with CUDA**) |
| OpenMVS | `v2.4.0` (build 2026-01-20) |
| FFmpeg | full build: NVDEC, NVENC, CUDA, `scale_cuda` all compiled in |

**Hard limits of these builds — not fixable by a flag:**

- **Ceres has no CUDA and no cuDSS.** `--GlobalMapper.ba_ceres_use_gpu` already defaults
  to `1`; COLMAP asks for the GPU and logs *"Falling back to CPU-based dense solvers"*.
  `--GlobalMapper.ba_backend` accepts **only `CERES`** (verified by passing an invalid
  value and reading the enum error). Bundle adjustment on GPU needs COLMAP rebuilt.
- **`colmap image_undistorter` has no GPU option at all.** (~1–4 s, irrelevant.)
- **Vocab-tree loop detection is CPU-only** in COLMAP. It *is* using a real vocab tree
  (`pairing.cc: Generating image pairs with vocabulary tree...`), so it is not wasted work.
- **OpenMVS 2.4.0 `TextureMesh` has no view-selection smoothing.**
  `view_selection_smoothing_iterations` is a COLMAP `mesh_texturer` / mvs-texturing
  option. Do not suggest it for `TextureMesh`. The flags this build *does* expose:
  `--cost-smoothness-ratio`, `--virtual-face-images`, `--patch-packing-heuristic`,
  `--empty-color`, `--global-seam-leveling`, `--local-seam-leveling`,
  `--max-texture-size`, `--resolution-level`, `--decimate`, `--close-holes`,
  `--sharpness-weight`, `--texture-size-multiple`, `--outlier-threshold`, `--cuda-device`.

---

## 3. The pipeline

Stage keys as they appear in `pipeline.log` and the SSE stream. Base stages, then the
conditional ones (multi-video and post-processing) that insert after a named stage.

```
extract → features → match → [crossmatch → connectivity] → mapper → undistort
   → densify → mesh → texture → products → [analysis → confidence → repair
   → completion → lod] → turntable
```

| key | what it does | engine | GPU? |
|---|---|---|---|
| `extract` | sample + sharpen frames | FFmpeg | ✅ NVDEC |
| `features` | ALIKED keypoints | COLMAP | ✅ ONNX CUDA EP |
| `match` | LightGlue + vocab-tree loop closure | COLMAP | ✅ matching; ❌ retrieval |
| `crossmatch` | cross-video pairs | COLMAP | ✅ |
| `connectivity` | overlap graph | JS | ❌ |
| `mapper` | global SfM (`global_mapper`), incremental fallback | COLMAP | ⚠️ positioning yes, **BA no** |
| `undistort` | dense workspace | COLMAP | ❌ (no path) |
| `densify` | depth maps + fusion | OpenMVS | ✅ CUDA (but see §7.1) |
| `mesh` | Delaunay + graph cut | OpenMVS | ✅ init; graph cut is CPU |
| `texture` | photographic atlas → GLB | OpenMVS | ✅ |
| `products` | orient, scale, export, report | JS | ❌ |
| `analysis`/`confidence`/`repair`/`completion`/`lod` | mesh QA & fill | JS | ❌ |
| `turntable` | 360° MP4 | JS raster + FFmpeg | ❌ raster; ✅ NVENC encode |

### Measured runs (the only two with full stage tables)

**Balanced, 80 frames, 964 s total** (`runtime/6bf51e19-…`, dense path
`openmvs-textured-atlas-mesh`):

| stage | time | share |
|---|---|---|
| **match** | **386 s** | **40%** |
| texture | 193 s | 20% |
| sparse cloud export | 180 s | 18.7% |
| densify | 91 s | 9.4% |
| mesh | 57 s | 5.9% |
| features | 39 s | 4% |
| masking | 15 s | 1.6% |
| undistort / products | 1–2 s | ~0% |

**Detailed, 127 frames, 9937 s (2 h 46 m)** (`runtime/3dbf702d-…`): extract 1 m03,
features 25 s, match 8 m07, SfM 8 m30, undistort 3 s, **densify 39 m55**,
mesh 54 s, **texture 1 h45 m+ (killed)**, products 24 s, turntable 49 s.

**Read this correctly:** the detailed run's texture catastrophe was a *bug*
(§5.3), since fixed — texture is now ~3 min. On the current code the slowest stages are
**match**, then **texture**, then **sparse cloud export**. Do not open a session by
optimising texture; it has already been fixed.

---

## 4. Module map

`lib/` is flat for the core and foldered for newer subsystems.

**Core pipeline**
- `reconstruct.mjs` — the orchestrator. Stage list, per-profile tuning (`mvsFor`,
  `qualitySettings`), the `run()` process helper, fallback chains. **Largest and most
  load-bearing file.** Most tuning questions land here.
- `openmvs.mjs` — densify / mesh / refine / texture invocations, `buildTexturedMesh()`,
  atlas validation, stage reuse (`upToDate`).
- `colmap.mjs` — COLMAP wrappers and model reading.
- `export3d.mjs` — `buildProducts()`, `computeSceneTransform()`, `writeCloudProducts()`.
- `report.mjs` — `buildReport()` / `reportToMarkdown()` → `report.{md,json}`.

**Geometry / IO**
`glb.mjs` (write), `glbtransform.mjs` (reorient, embed images, **buffer consolidation**),
`glbmesh.mjs`, `ply.mjs`, `png.mjs`, `geometry.mjs`, `meshdata.mjs`, `meshislands.mjs`,
`bvh.mjs`, `spatial.mjs`, `gravity.mjs`, `peaks.mjs`.

**Rendering / products**
`meshrender.mjs` (software rasteriser — the turntable's renderer), `turntable.mjs`,
`terrain.mjs` (2.5D DSM), `texture.mjs`, `meshcolor.mjs`, `buildings.mjs` (LOD1 blocks),
`views.mjs`, `skymask.mjs`, `image.mjs`.

**Subsystems (newest, added 2026-11-28)**
- `multivideo/` — multi-clip input, dedup, cross-matching, registration, manifest.
- `confidence/` — per-surface camera coverage, reprojection error, point support, scoring.
- `meshrepair/` — cleanup, components, boundaries, bounded hole filling, smoothing,
  texture preservation, provenance.
- `completion/` — **estimated** walls / top view / ground where the drone never looked
  (`walls.mjs`, `topview.mjs`, `repaint.mjs`, `observed.mjs`, `level.mjs`).
- `lod/` — simplification with measured geometric error.
- `enhance/` — worker-based enhancement runner.

**Infrastructure**
`api.mjs`, `artifacts.mjs`, `uploads.mjs`, `tasks.mjs`, `hardware.mjs` (tier
classification → VRAM caps), `telemetry.mjs` (GPU polling), `logger.mjs`,
`external.mjs`, `preprocess.mjs`.

**Docs already in repo:** `README.md` (262 lines), `ARCHITECTURE.md` (179),
`docs/API.md` (145), `docs/ENHANCEMENTS.md` (155). `SkyForge_Upgrade_Plan.md` is
largely superseded.

---

## 5. Settled decisions — do not re-litigate

Each of these was measured. The evidence is in the code comments and commit messages.
If Claude proposes reversing one, ask it to first explain the measurement below.

### 5.1 No atlas V flip
OpenMVS 2.4.0 writes **glTF-conformant top-left UVs**. Applying `flipTextureV` put
**100%** of faces onto empty fill; without it **97.7%** land on photography.
`reconstruct.mjs` carries the comment *"NO atlas V flip here. Measured, do not 'fix'
this again."* A black-looking model is **not** a UV-flip problem.

### 5.2 A GLB may hold only ONE binary chunk
OpenMVS splits a large mesh across multiple atlases and emits a **second glTF buffer**.
Collapsing `json.buffers` to one entry without moving the bytes leaves dangling
`bufferView.buffer` indices, and every loader dies with
`Cannot read properties of undefined (reading 'type')` — on a file that is the right
size with a plausible triangle count. `glbtransform.mjs consolidateBuffers()` merges
them. `tools/validate-glb.mjs` now checks for this.
*Also:* `buffers[0].byteLength` is legitimately up to **3 bytes less** than the BIN
chunk — that is mandatory 4-byte padding, not corruption.

### 5.3 `--virtual-face-images` must stay 0
Introduced as "the principled attack on the 36k patches". Measured on one 127-frame
scene, same mesh both ways:

| | `3` | `0` |
|---|---|---|
| patches | 149,665 | **35,046** |
| atlases | 2 | **1** |
| prim[1] UVs | −9.82 … 14.53 ✗ | n/a (single primitive) |
| texture time | 8 m28 | **3 m02** |

It **quadrupled** patch count, forced a second atlas, and emitted out-of-range UVs for
all 120,947 texcoords in the overflow primitive (15.5% of the mesh sampling nothing).
The damage only appears when the atlas overflows, so it hides on small scenes.

### 5.4 Texturing runs on the GPU
Was pinned to `--cuda-device -2` (CPU) after a corrupt bake. The corruption was
actually §5.3. Texture was **the only heavy stage on CPU and ate 63%** of a 2 h 46 m run.
Now `-1`. Guard is downstream: `atlasLooksPhotographic()` rejects a bad atlas and falls
back to vertex colours. `SKYFORGE_TEXTURE_CUDA=0` reverts.

### 5.5 `--patch-packing-heuristic 100`, not 3
`3` is near-best-fit. Packing is **super-linear in patch count**; a "tighter atlas" is
unbuyable at high fragmentation. `100` is best-speed and only wastes atlas area.

### 5.6 `--cost-smoothness-ratio` is NOT a patch-count lever
Tried at `0.02`: **149,665 patches vs 149,664** at the default. It trades per-patch view
quality and merges nothing. Left at the OpenMVS default `0.1`. Wired only for deliberate
profile overrides.

### 5.7 Seam levelling is ON
Off previously on the hypothesis that its solve blacked out face interiors while sparing
padding. Real cause was §5.3. With levelling off, every patch keeps its source frame's
exposure, and drone auto-exposure drifts across a flight — the model becomes a patchwork
of mismatched brightness. This is **the biggest lever on how the texture looks**.
`SKYFORGE_SEAM_LEVELING=0` reverts.

### 5.8 Texture from `scene.mvs`, not `scene_dense.mvs`
`DensifyPointCloud --resolution-level 1` halves every image **and writes that working
resolution into the scene it saves**. So `scene_dense.mvs` describes 960×534 images while
`dense/images/` holds 1920×1068, and OpenMVS reported *"0.49 MPixels/image"* at the
texture stage — a quarter of the captured pixels, for a soft, muddy atlas. The downscale
exists to make depth-map *search* affordable; texturing does no depth search.

### 5.9 Shade in linear light, and barely shade a textured model
A photographic atlas already contains the real sunlight. The rasteriser multiplied a
*second* lambert term on top, taking surfaces facing away down to **55%** of their
photographed colour. Now `0.88 + 0.12·|n·sun|` when textured, original `0.55 + 0.45`
for flat/vertex-colour. Multiplying an sRGB value is also simply wrong — it crushes
midtones and skews hue per channel — so shading goes through sRGB↔linear tables.

### 5.10 A DSM cannot produce walls
`terrain.mjs` is a 2.5D height field: one height per XZ cell. `rasterizeSurface` discards
verticals and `buildTerrain` drops quads spanning more than `24 × cellSize`. Vertical
geometry is **structurally impossible** there. If output looks 2.5D, check
`metadata.densePath`: it must be `openmvs-textured-atlas-mesh`, not `colmap-dsm`.

### 5.11 The physical limit is honest, not a bug
A single nadir/forward pass cannot see facades. No software fixes that. Oblique 30–45°
orbits are the answer. `completion/` **estimates** unseen walls — label that output as
estimated, never as measured.

---

## 6. Traps that have already cost time

### 6.1 OpenMVS logs to its OWN file, not stdout
`DensifyPointCloud` and `TextureMesh` write progress to
`runtime/<job>/mvs/<Tool>-<timestamp>.log`. The orchestrator's idle detector watches
stdout, so it prints **"still running (NNNNs since last engine output)"** while the
engine is working perfectly. This caused two misdiagnoses: a healthy 40-minute densify
reported as hung, and a monitor pointed at a stdout file that stayed empty forever.

**Always read the engine's own log.** `ls -t runtime/<job>/mvs/*.log | head -1`.

### 6.2 A frozen log is not proof of a hang — measure CPU
`TextureMesh` emits **nothing** between "Assigning the best view to each face" and
completion. To tell hung from busy, sample accumulated CPU time **in one process with a
known interval** (two separate calls give garbage because process startup dominates):

```powershell
$p=Get-Process -Id <PID>; $t0=$p.CPU; $w=Get-Date; Start-Sleep -Seconds 30
$p.Refresh(); "cores={0:N2}" -f (($p.CPU-$t0)/((Get-Date)-$w).TotalSeconds)
```

Beware the long view too: a process can burn 9 cores *now* and have averaged 0.37 cores
over the last hour. Both numbers matter.

### 6.3 Killing processes on Windows
`pkill -f "node server.mjs"` from Git Bash **does not touch Windows processes**. It exits
cleanly and nothing dies. Use `taskkill //PID <pid> //T //F` (double slashes in Git Bash).
A server that then fails to bind exits silently on `EADDRINUSE`, so the old one keeps
serving and your patch looks like it did nothing. Verify with
`Get-NetTCPConnection -LocalPort 8787 -State Listen`.

### 6.4 Two shells, two syntaxes
The Bash tool is **Git Bash / POSIX**. PowerShell here-strings (`@'…'@`) inside it
silently corrupt content — a commit message once gained a literal `@` subject line. Use
heredocs in Bash, here-strings only in PowerShell. PowerShell here is **5.1**: no `&&`,
no `??`, no ternary.

### 6.5 `MESH_TIMEOUT` is 120 minutes
`openmvs.mjs` sets 90 min for densify and 120 min for mesh/texture, and `run()` honours
`options.timeoutMs`. A texture stage that exceeds it is killed and the pipeline **falls
back to a vertex-coloured mesh** — you still get a model, just not a textured one.

### 6.6 NVENC rejects small frames
A 64×64 probe fails with *"Frame Dimension less than the minimum supported value"* and
looks like "NVENC unavailable" on a machine where it works fine at 1280×720. Probe at
**256×256**.

### 6.7 NVENC needs `-b:v 0` for constant quality
`-rc vbr -cq N` **without** `-b:v 0` keeps NVENC's own default bitrate ceiling and clamps
to it — soft, blocky output with banded skies regardless of `-cq`.

### 6.8 Trust your measurement script less than the data
A three.js `Box3.setFromObject` reading said the model was 1364 m tall against an expected
233 m, which led to a whole wrong theory about floater geometry. Applying the scene
transform to all 446,592 vertices **by hand** gave 233.4 m, matching exactly. The script
was wrong, not the mesh. `lib/meshislands.mjs` carries a header warning not to re-justify
it on bounding boxes.

### 6.9 Reports on disk can predate the code
`mesh faces: 0` / `0% coverage` appears in every report from 2026-11-27, which looks like
a live bug. The `meshFaces` plumbing landed in `ca6cc07` on **2026-11-28 01:07** — after
those runs. Running `glbTriangleCount`'s logic by hand on those same GLBs returns 399,988
and 266,263. **Check commit dates against run timestamps before filing a bug.**

---

## 7. Open problems

### 7.1 Densify is NOT GPU-bound — it is pass-count and I/O bound
Measured on 127 frames: **381 depth-map estimations for 127 images** (exactly `1 + 2`
passes each, from `subResolutionLevels`), **39 m52 total**, but individual maps completed
in **263 ms–1.7 s** at 960×534 — roughly **6 minutes of actual CUDA kernel time**. The
other ~32 minutes is per-pass overhead: image loading and depth-map serialisation between
passes, visible as **7.4 M page faults** against a peak working set of only 1.92 GB.

There is no GPU fix. The lever is the pass count. `subResolutionLevels` was reduced
`2 → 1` (a third fewer estimations, coarse initialisation retained). `0` would save
another third but drops initialisation entirely — a real quality risk on low-texture
roofs and roads. **This change is unverified; watch roof/road noise.**

### 7.2 `match` is now the slowest stage — 386 s, 40%
Untouched so far. LightGlue matching itself is on the GPU; candidates for the cost are
`--SequentialMatching.overlap` combined with `quadratic_overlap 1` (pair count drives
match time) and CPU-only vocab-tree retrieval for loop closure. **Not yet investigated.**

### 7.3 Sparse point cloud export — 180 s, 18.7%
A CPU stage taking nearly a fifth of a balanced run. Not investigated.

### 7.4 The false stall warning
§6.1. The idle detector should also watch `mvs/*.log`, or report CPU activity, so a
healthy 40-minute stage stops announcing itself as hung. **Still not fixed.**

### 7.5 Nothing since 2026-11-28 has been run end to end
`multivideo/`, `confidence/`, `meshrepair/`, `completion/` and `lod/` (≈3,000 new lines
across two commits) have **no run report on disk**. The newest `report.md` is from
Nov 27 15:16, before all of it. Treat those subsystems as unproven in practice.

### 7.6 Self-test
`npm run selftest` was **25/27** at commit `22bad30`, with two pre-existing failures in
frame-sampling logic (`rapid samples a one-minute flight at about 2 fps`,
`a low frame override cannot starve rapid`). Re-run to get the current number.

### 7.7 Disk
`runtime/` is **20 GB**, `engines/` 3.4 GB, `output/` 477 MB. `runtime/` is deliberately
**never auto-deleted** — removal must stay operator-triggered.

---

## 8. GPU coverage summary

Everything that *can* be on the GPU is. Verified from run logs, not from config.

| On GPU | Evidence |
|---|---|
| frame extract | `Frame extraction: NVDEC hardware decode` |
| ALIKED features | `onnxruntime::cuda::` in log |
| LightGlue matching | `--FeatureMatching.use_gpu 1` |
| global positioning | `--GlobalMapper.gp_use_gpu 1` |
| densify | `CUDA device 0 initialized: NVIDIA GeForce RTX 4060` |
| mesh | same |
| texture | same, since §5.4 |
| turntable encode | `h264_nvenc`, probed at runtime |

| Cannot be, and why | Cost |
|---|---|
| bundle adjustment — Ceres built without CUDA or cuDSS; `CERES` is the only backend | part of SfM |
| `image_undistorter` — no GPU option exists | 1–4 s |
| vocab-tree retrieval — CPU-only in COLMAP | part of match |
| products, confidence, repair, completion, LOD — JS | ~2–24 s each |
| turntable rasteriser — software JS; would need headless WebGL | ~49 s |

Device is pinned to `gpu_index 0` on features, matching and global positioning, because
the default `-1` means "every GPU" and this is a hybrid-graphics laptop with Intel
integrated graphics beside the 4060.

---

## 9. Commands

```bash
npm run selftest                  # unit checks
npm run api                       # server on :8787
npm run dev                       # frontend
npm run reconstruct -- videos/input.mp4 --balanced
node tools/validate-glb.mjs <file.glb>      # structural + black-render defects
node tools/render-glb.mjs <file.glb> --out=output/verify --views=all
node tools/bench.mjs --from-logs            # per-stage timings from existing logs
```

**Inspecting a run** (`runtime/<job>/`):

| path | what |
|---|---|
| `pipeline.log` | orchestrator stage log |
| `mvs/<Tool>-<ts>.log` | **the engine's real log** — see §6.1 |
| `products/model.glb` | the deliverable |
| `products/report.md` | metrics, stage timings, limitations |
| `products/metadata.json` | `densePath`, `scaleApplied`, extent, orientation |

**Environment variables** (all read at runtime):

```
SKYFORGE_DSM              SKYFORGE_MESH_REFINE      SKYFORGE_REUSE
SKYFORGE_FEATURES         SKYFORGE_NO_ATLAS         SKYFORGE_RUNTIME
SKYFORGE_MAPPER           SKYFORGE_NO_BLURFILTER    SKYFORGE_SEAM_LEVELING
SKYFORGE_MAX_FRAMES       SKYFORGE_NO_MVS           SKYFORGE_SPLAT
SKYFORGE_WORKER_HEAP_MB   SKYFORGE_NO_NVDEC         SKYFORGE_TEXTURE_CUDA
SKYFORGE_ENHANCE_TIMEOUT_MIN
```

---

## 10. Diagnostic playbook

**"The model won't load / viewer error"**
→ `node tools/validate-glb.mjs <glb>` first. `Cannot read properties of undefined
(reading 'type')` is §5.2. Check `prim[*] TEXCOORD_0 ... outside [0,1]` — if ~100% on a
second primitive, that is §5.3.

**"The texture is black or patchy"**
→ Do **not** reach for the V flip (§5.1). Check, in order: is `--virtual-face-images 0`
(§5.3); is seam levelling on (§5.7); what share of atlas texels are near-black. A healthy
bake measured **84.79% photographic, 13.79% unobserved grey, 1.42% near-black**
(threshold is 2%).

**"It looks flat / 2.5D"**
→ Check `metadata.densePath` (§5.10). If it is `colmap-dsm` the mesh path failed and the
height model stood in — find the degraded stage in `pipeline.log`. If it *is* a real
mesh, the cause is capture geometry (§5.11), not software.

**"A stage is hung"**
→ §6.1 then §6.2. Read the engine log, then measure CPU over a known interval. Do not
trust the "still running" warning.

**"It's too slow"**
→ Current order is `match` (40%), `texture` (20%), `sparse export` (18.7%). Texture is
already fixed — don't start there. Densify is §7.1: pass count, not GPU.

**"The video colour is wrong"**
→ Was it rendered from a **vertex-coloured** model? Point-cloud vertex colours are
inherently blotchy next to an atlas; check `densePath`. Then §5.9 (shading) and the
encode's Rec.709 tagging — untagged `rgb24 → yuv420p` makes every player guess the matrix.
