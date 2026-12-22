# Desktop build

## Layout

| File | What it does |
|---|---|
| `main.cjs` | Electron window; starts `server.mjs` in Electron's own Node via `utilityProcess.fork` |
| `preload.cjs` | The only renderer bridge — four functions, no filesystem or shell |
| `installer.cjs` | First-run engine download: resume, checksum, stage, verify, swap |
| `engines.manifest.json` | What to download, from where, and the SHA-256 to require |
| `setup/setup.html` | First-run screen |
| `sample/` | Bundled sample reconstruction, assembled by `npm run sample` |

## Why the engines are not in the installer

They are ~1.1 GB (COLMAP 364 MB, cuDNN 668 MB, FFmpeg 100 MB, OpenMVS 11 MB).
Bundling them would make every download and every update enormous. They go to
`%LOCALAPPDATA%\Skyforge\engines`, which also means uninstalling the app does not
throw away a user's reconstructions in `%LOCALAPPDATA%\Skyforge\runtime`.

`lib/paths.mjs` exists for exactly this: `SKYFORGE_ENGINES` and
`SKYFORGE_RUNTIME` relocate both trees, and `main.cjs` sets them.

## Before a release: fill in the checksums

`installer.cjs` **refuses** any manifest entry whose `sha256` is `null`. This is
deliberate — it downloads a few hundred megabytes of native binaries that the app
then runs as child processes, and unverified bytes are not worth the convenience.

```bash
npm run checksums              # all entries
npm run checksums -- --only colmap,ffmpeg
```

Paste the printed values into `engines.manifest.json`. Re-run after any URL
change: these are "latest" URLs for FFmpeg, so its bytes change over time.

## Pinned on purpose

- **OpenMVS 2.3.0, not 2.4.0.** The official 2.4.0 CUDA build contains GPU code
  for RTX 40-series only and dies with `CUDA error ... named symbol not found
  (code 500)` on anything else (openMVS issue 1315). The development machine is
  an RTX 4060, so this fault is **invisible here** and would break most buyers.
  Do not bump it without testing on a non-40-series NVIDIA card.
- **cuDNN from the PyPI wheel.** A wheel is a zip, so it is unpacked directly and
  the app never needs Python. `npm run setup:cudnn` shells out to pip, which a
  packaged build cannot rely on.
- **System32 `tar.exe` by absolute path.** A bare `tar.exe` resolves to whatever
  is first on PATH; Git for Windows installs GNU tar, which reads `C:\...` as
  `host:path` and fails with *"Cannot connect to C: resolve failed"*. Measured:
  the bare name could not unpack a single archive, the absolute path worked.

## Building

```bash
npm run sample      # assemble the bundled sample from output/latest
npm run dist        # -> release/Skyforge-Setup-<version>.exe
```

Per-user NSIS, no administrator rights, which is also what an MSIX wrapper for
the Microsoft Store expects later.

## Signing

Unsigned installers trip SmartScreen. Set `CSC_LINK` and `CSC_KEY_PASSWORD` in
the release environment once an OV/EV certificate exists. Never commit the
certificate.

## Still to do

- Checksums for `ffmpeg`, `colmap` and `cudnn` (see above).
- `desktop/build/icon.ico` — electron-builder falls back to the Electron icon
  without it.
- Test the built installer on a clean Windows VM with no Node, no Python and no
  engines. That is the only test that proves the product.
