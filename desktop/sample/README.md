# Bundled sample reconstruction

This folder is **populated at release time, not committed**. Run:

```bash
node tools/make-sample.mjs
```

It copies a finished reconstruction out of `output/latest/` into this folder, so
every installed copy of Skyforge opens on something real even on a machine that
cannot reconstruct — no NVIDIA GPU, or engines not downloaded yet. Without it the
app opens to an empty console, which tells someone evaluating it nothing.

`electron-builder.yml` maps this folder to `app/output/latest` in the packaged
build, which is exactly where `server.mjs` already looks for the pseudo-job it
serves under the id `sample` (see `sampleJob()` in `server.mjs`).

The media is git-ignored because a 23 MB mesh and a 4 MB video do not belong in
version control. Keep what ships here small — it is in every download.

**It is somebody else's flight.** The UI labels it a sample in the library list,
in its stage line and in its format string. Never let it read as a measurement
of the user's own footage.
