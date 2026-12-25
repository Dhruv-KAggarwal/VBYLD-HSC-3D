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
- [ ] `npm run setup:models` has been run, so the subject picker and the AI gap
      filling are in the build.
- [ ] `npm run selftest` passes completely.
- [ ] Bump `version` in `package.json`.

## 2. Build

```
npm run dist
```

`predist` draws the icon, builds the frontend, assembles the demo sample and
writes `desktop/integrity.json`, a list of checksums. The installed app refuses to
start if its service files no longer match, so never edit files inside a build:
change the source and build again. This stops casual tampering with the licence
check, not a determined attacker.
The output is `release/Skyforge-Setup.exe` (~243 MB).

The filename is **deliberately versionless**. GitHub resolves
`/releases/latest/download/<name>` only on an exact filename, and the website's
download button depends on that permalink. The version lives in the release tag
and in the EXE's own metadata.

### A folder to test with

```
npm run portable
```

writes `Skyforge-Test/`: the same app with the engines beside `Skyforge.exe`, so
nothing is downloaded. It is for testing on your own machines. Do not hand it to
customers as it is: unlike the installer it redistributes the engines, and
OpenMVS is AGPL-3.0.

### The Mac app

It can only be built on a Mac, so GitHub does it: push to the `mac` branch, or run
"Mac app" from the Actions tab once the workflow is on `main`. The run builds
FFmpeg and COLMAP (`tools/mac/build-engines.sh`), packages the app, opens it, and
builds a model from a short clip. `Skyforge-Mac.dmg` is attached to the run. Attach it to the
same release as the EXE, under exactly that name.

It needs an Apple chip and macOS 15. Without an Apple Developer certificate, macOS
blocks the first start until the person allows it in System Settings, Privacy &
Security. To sign it, add the secrets `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`,
`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` to the repository.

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
`website`. `vercel.json`
runs the build. Accounts and payments: [website/ACCOUNTS.md](website/ACCOUNTS.md).
Redeploys do not touch the installer, which
lives on GitHub Releases.

Then click the download button on the live site. That one click is the whole
chain — Vercel redirect, GitHub permalink, asset name — and it is the only way
to know all three agree.

---

## Still outstanding before you charge money

**Two engine parts are not licensed for commercial use.** The solver inside
OpenMVS's mesh step is research-only, and COLMAP's SIFT fallback is
non-profit-only. [THIRD-PARTY.md](THIRD-PARTY.md) has the details and the way out.

**The licence check is built but off.** Until accounts are set up and `required` is
`true` in `lib/account.config.json`, anyone with the installer can use everything.
[website/ACCOUNTS.md](website/ACCOUNTS.md) has the steps.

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

### Satellite imagery

The before/after view can show Esri World Imagery Wayback, the 2016 Sentinel-2
mosaic by EOX, or a tile service the customer has licensed.

- **Sentinel-2 cloudless 2016** is CC BY 4.0: commercial use is fine with the
  attribution the app already shows. It is coarse (10 m). Later years are
  non-commercial, so do not switch to them.
- **Esri Wayback** is the sharp, dated source. Its terms allow viewing with
  attribution and forbid bulk download and redistribution; the app shows tiles
  and never saves them. Whether a *paid* app may use it without an ArcGIS
  subscription is not something this repository can settle. Get Esri's answer, or
  a subscription, before charging money. To ship without it, remove the
  `findDates` call in `src/components/SatellitePanel.jsx`.

## Store notes

**Microsoft Store** is feasible via MSIX. Certification favours a self-contained
package, so the Store build should be the full offline installer variant rather
than this slim one.

**Apple's App Store is not a target.** This is Windows x64 on CUDA: COLMAP's
CUDA path, the OpenMVS kernels and NVDEC do not exist on Apple silicon. Treat
macOS as a different product, not a build target.
