# Third-party software in Skyforge

Read from each project's own licence files on 2026-12-23. This is not legal
advice.

## Shipped inside the app

| Component | Licence |
|---|---|
| Electron 45 (includes Chromium, Node.js) | MIT; Chromium notices in `LICENSES.chromium.html` |
| React, React DOM 19 | MIT |
| three.js 0.186, with its Draco and Basis decoders | MIT; decoders Apache-2.0 |
| jpeg-js 0.4 | BSD-3-Clause |
| SAM 2.1 tiny (outlines the thing you click) | Apache-2.0 |
| Depth Anything V2 Small (fills gaps with AI; the larger sizes are non-commercial and not used) | Apache-2.0 |
| ONNX Runtime 1.31 | MIT |
| DirectML, DirectX Shader Compiler (with ONNX Runtime) | Microsoft terms, redistribution allowed with the app; read them before release |
| Lucide icons | ISC |
| Archivo typeface | OFL-1.1 |
| TripoSG code in `tools/python/triposg` | MIT, parts Apache-2.0; see its `LICENSE` and `NOTICE` |

## Downloaded on first run from the original publisher

Each runs as a separate program that Skyforge starts.

| Component | Licence | Selling an app that uses it |
|---|---|---|
| FFmpeg 8.1, LGPL build | LGPL | Fine |
| COLMAP 4.2 | BSD-3-Clause | Fine, except the SiftGPU part below |
| ALIKED feature model | BSD-3-Clause | Fine |
| LightGlue matching model | Apache-2.0 | Fine |
| cuDNN 9 | NVIDIA licence | Downloaded by the user from PyPI; not redistributed |
| OpenMVS 2.3.0 | AGPL-3.0 | See below |

## Shipped inside the Mac app only

Built by `tools/mac/build-engines.sh`, with the libraries they need from Homebrew.

| Component | Licence |
|---|---|
| FFmpeg 8.1, without its GPL parts, and libwebp | LGPL; BSD-3-Clause |
| COLMAP 4.2, without SiftGPU, LSD and CGAL | BSD-3-Clause |
| Ceres, SuiteSparse, OpenImageIO, Boost and the other libraries COLMAP needs | Mostly permissive. SuiteSparse has GPL and LGPL parts; check them before selling the Mac app |

The Mac app downloads OpenMVS 2.4.0 (AGPL-3.0) from its publisher on first start, so
points 1 and 2 below apply to it as well.

## Downloaded only when someone installs the AI add-on

| Component | Licence |
|---|---|
| TripoSG model | MIT |
| DINOv2 large, its picture encoder | Apache-2.0 |
| Python 3.13 | PSF-2.0 |
| PyTorch 2.9 for CUDA 12.8 | BSD-3-Clause; contains NVIDIA CUDA libraries under NVIDIA's terms |
| Diffusers, Transformers, Accelerate and the packages in `tools/python/ai-requirements.txt` | Apache-2.0, MIT, BSD, MPL-2.0 (certifi, tqdm) |

TripoSG's own demo also uses RMBG (non-commercial), FlashVDM (not licensed in the
EU, UK and South Korea) and diso (non-commercial). None of them is used here.

## Must be settled before Skyforge is sold

1. **IBFS inside OpenMVS: research use only.** `ReconstructMesh`, which builds
   every mesh, is compiled with the IBFS solver (`DELAUNAY_MAXFLOW_IBFS` in
   `libs/MVS/SceneReconstruct.cpp`). OpenMVS's `COPYRIGHT.md` says IBFS "can be
   used for research purposes only". Either build OpenMVS with that line off,
   which switches to the Boost solver, or get permission from its authors
   (Tel Aviv University). A build of your own must also be tested for speed and
   quality.
2. **OpenMVS is AGPL-3.0.** Running it as a separate, unmodified program that the
   user downloads is the most careful arrangement. If you distribute it, or a
   changed build such as the one in point 1, you must offer its full source.
3. **SiftGPU inside COLMAP: non-profit use only.** Skyforge uses ALIKED, not
   SIFT, whenever cuDNN is installed, and falls back to SiftGPU only without it.
   Before selling, make cuDNN required or remove that fallback.

## Kept out of the installer

- `tools/python/hloc_match.py` uses SuperPoint, whose weights are for
  non-commercial research only.
- The FFmpeg in this checkout's `engines/` is a GPL build, so the
  `Skyforge-Test` folder is for your own testing, not for customers.

Satellite picture terms are in [RELEASING.md](RELEASING.md#satellite-imagery).
