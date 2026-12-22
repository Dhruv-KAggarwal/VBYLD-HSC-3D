# Skyforge download site

Static marketing and download page, deployed as its own Vercel project.

## Deploying

In Vercel, create a project from this repository and set **Root Directory** to
`website`. There is no build step — it is plain HTML and the Tailwind Play CDN.

## Where the installer lives

**Not here.** Vercel's static hosting is not meant for a 150 MB binary and a
redeploy would re-upload it every time. The installer is published as a GitHub
Release asset, and `/download/latest` in `vercel.json` redirects to it, so the
public URL survives every version bump.

Before the first release, update the `destination` in `vercel.json` to the real
repository, and publish an asset named `Skyforge-Setup.exe`.

## Claims on this page

Every figure here is measured on the reference machine (RTX 4060 Laptop 8 GB,
i7-14700HX, 16 GB RAM) and is traceable to a report in `runtime/<job>/products/`.
Do not add a performance claim that is not. In particular, no "N second"
reconstruction claim belongs here until it is measured end to end -- see
`tools/bench-keyframes.mjs` and `tools/python/da3_compare.py`.
