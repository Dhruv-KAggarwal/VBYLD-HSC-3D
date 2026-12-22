# Releasing Skyforge

Everything needed to turn this repository into a download a stranger can run.

---

## 1. Before you build

- [ ] **Re-run the engine checksums.** `npm run checksums` fetches every URL in
      `desktop/engines.manifest.json` and hashes the bytes. If any digest has
      changed, the upstream file changed under you — find out why before you
      ship it; do not just paste the new value in.
- [ ] **Check no URL has become mutable.** Every entry must point at something
      immutable: a GitHub release asset under a fixed tag, or a PyPI file URL.
      A `latest` or `release` URL silently breaks first-run install for every
      user the day its bytes change. This has already bitten this project once
      — see the `pinnedBecause` note on the ffmpeg entry.
- [ ] **No non-commercial weights anywhere.** Checkpoint licences are set per
      checkpoint and have changed before. Nothing CC BY-NC may reach the
      installer: that rules out DA3-LARGE/GIANT/NESTED, VGGT-1B's default
      weights and π³. Re-verify against each model card, not a summary.
- [ ] `npm run selftest` — 27/29 is the expected baseline; the two failures are
      the documented frame-sampling ones. Anything else is a regression.
- [ ] Bump `version` in `package.json`.

## 2. Build

```
npm run dist
```

`predist` draws the icon, builds the frontend and assembles the demo sample.
The output is `release/Skyforge-Setup.exe` (~153 MB).

The filename is **deliberately versionless**. GitHub resolves
`/releases/latest/download/<name>` only on an exact filename, and the website's
download button depends on that permalink. The version lives in the release tag
and in the EXE's own metadata.

## 3. Publish the release

```
git tag v0.1.0 && git push origin v0.1.0
gh release create v0.1.0 release/Skyforge-Setup.exe \
  --title "Skyforge 0.1.0" \
  --notes "What changed in this build."
```

The asset must be named exactly `Skyforge-Setup.exe`, or
`skyforge.<your-domain>/download/latest` returns 404.

Verify the permalink before announcing:

```
curl -sIL https://github.com/Dhruv-KAggarwal/VBYLD-HSC-3D/releases/latest/download/Skyforge-Setup.exe | grep -i "^HTTP"
```

## 4. Deploy the website

In Vercel, create a project from this repository with **Root Directory** set to
`website`. There is no build step. Redeploys do not touch the installer, which
lives on GitHub Releases.

Then click the download button on the live site. That one click is the whole
chain — Vercel redirect, GitHub permalink, asset name — and it is the only way
to know all three agree.

---

## Still outstanding before you charge money

These are known gaps, written down so they are not discovered by a customer.

**Code signing.** The build logs `no code signing certificate configured`. An
unsigned installer gives every user a SmartScreen "unrecognised publisher"
warning, and a good fraction of them will stop there. You need an OV or EV
certificate from a CA; EV gets SmartScreen reputation immediately, OV earns it
over time and downloads. Set `CSC_LINK` and `CSC_KEY_PASSWORD` in the release
environment — never commit the certificate.

**A clean-machine test.** Nothing proves this product except installing the
built EXE on a Windows machine with no Node, no Python and no engines. Confirm:
first run downloads and checksums every engine; a real reconstruction completes
and writes `model.glb`; the app survives a reboot; uninstall leaves the user's
output in place.

**A non-RTX-40 NVIDIA GPU.** OpenMVS is pinned to 2.3.0 because the official
2.4.0 CUDA build ships GPU code for RTX 40-series only and dies with
`CUDA error ... named symbol not found (code 500)` on anything else. The
development machine is a 4060, so that whole class of failure is invisible here.
Until someone runs it on a 20- or 30-series card, the pin is reasoning, not
evidence.

**A machine with no NVIDIA GPU**, to confirm preflight blocks the run with a
named reason and the app still opens on the bundled sample.

**Third-party notices.** The engines are downloaded at run time from their
original publishers rather than redistributed, which is the cleanest
arrangement, and each runs as a separate process invoked over its CLI. Ship the
licence texts and attribution anyway. Have counsel confirm before you take
money — the licence findings in this repository are read from source, but they
are not legal advice.

## Store notes

**Microsoft Store** is feasible via MSIX. Certification favours a self-contained
package, so the Store build should be the full offline installer variant rather
than this slim one.

**Apple's App Store is not a target.** This is Windows x64 on CUDA: COLMAP's
CUDA path, the OpenMVS kernels and NVDEC do not exist on Apple silicon. Treat
macOS as a different product, not a build target.
