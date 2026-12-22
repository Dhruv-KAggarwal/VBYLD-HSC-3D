"""
Judge DA3's predicted camera track against COLMAP's for the same frames.

This is the quality gate the fast path turns on. Depth maps are hard to score
without ground truth, but camera pose is not: COLMAP solved these exact frames
with bundle adjustment, and that solution is the reference this project already
ships products from.

Both tracks are up to an arbitrary similarity transform, so the comparison is a
Procrustes fit (rotation, uniform scale, translation) of DA3's camera centres
onto COLMAP's, and then the residual. A track that is geometrically right fits
with a small residual relative to the scene size; one that is wrong does not fit
at all, however plausible each individual depth map looks.
"""

import argparse
import json
import sys

import numpy as np


def procrustes(source: np.ndarray, target: np.ndarray):
    """Best rotation+scale+translation taking `source` onto `target`."""
    src_mean = source.mean(axis=0)
    tgt_mean = target.mean(axis=0)
    src = source - src_mean
    tgt = target - tgt_mean

    covariance = src.T @ tgt / len(src)
    u, singular, vt = np.linalg.svd(covariance)
    correction = np.eye(3)
    # Guard against a reflection, which would "fit" a mirrored track.
    if np.linalg.det(u) * np.linalg.det(vt) < 0:
        correction[2, 2] = -1.0
    rotation = (u @ correction @ vt).T

    variance = (src ** 2).sum() / len(src)
    scale = float((singular * np.diag(correction)).sum() / variance) if variance > 0 else 1.0

    fitted = scale * (rotation @ src.T).T + tgt_mean
    return fitted, scale, rotation


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pred", required=True, help=".npz written by da3_probe.py")
    parser.add_argument("--colmap", required=True, help="poses JSON from readCameraPoses")
    args = parser.parse_args()

    pred = np.load(args.pred)
    extrinsics = pred["extrinsics"][0]           # (N, 3, 4) world-to-camera
    count = len(extrinsics)

    # Camera centre in world coordinates: C = -R^T t
    centres = np.stack([-e[:, :3].T @ e[:, 3] for e in extrinsics])

    reference = json.load(open(args.colmap, "r", encoding="utf-8"))
    by_name = {entry["name"]: entry for entry in reference}

    # Compare the frames the model actually saw. Assuming the first N silently
    # compared one set of cameras against a different set, which is a residual
    # measurement of nothing.
    if "frame_names" in pred:
        names = [str(n) for n in pred["frame_names"]]
        chosen = [by_name[n] for n in names if n in by_name]
        if len(chosen) != count:
            missing = [n for n in names if n not in by_name]
            raise SystemExit(f"{len(missing)} predicted frames absent from the COLMAP model: {missing[:5]}")
    else:
        chosen = sorted(reference, key=lambda entry: entry["name"])[:count]
        if len(chosen) != count:
            raise SystemExit(f"need {count} reference poses, have {len(chosen)}")
    target = np.array([entry["center"] for entry in chosen], dtype=np.float64)

    fitted, scale, _ = procrustes(centres.astype(np.float64), target)
    residual = np.linalg.norm(fitted - target, axis=1)

    # Scale the error by how far the camera actually travelled, so the number
    # means something independent of the scene's arbitrary units.
    span = float(np.linalg.norm(target.max(axis=0) - target.min(axis=0)))
    path = float(np.linalg.norm(np.diff(target, axis=0), axis=1).sum())

    print(f"frames compared        : {count}")
    print(f"COLMAP track extent    : {span:.3f} (scene units)")
    print(f"COLMAP path length     : {path:.3f}")
    print(f"similarity scale fitted: {scale:.4f}")
    print()
    print(f"camera-centre residual after alignment:")
    print(f"  mean   : {residual.mean():.4f}  ({residual.mean() / span * 100:.2f}% of track extent)")
    print(f"  median : {np.median(residual):.4f}")
    print(f"  max    : {residual.max():.4f}  ({residual.max() / span * 100:.2f}% of track extent)")
    print()

    depth = pred["depth"][0]
    conf = pred["depth_conf"][0]
    finite = np.isfinite(depth)
    print("depth sanity:")
    print(f"  finite       : {finite.mean() * 100:.1f}%")
    print(f"  range        : {np.nanmin(depth):.3f} .. {np.nanmax(depth):.3f}")
    print(f"  median       : {np.nanmedian(depth):.3f}")
    print(f"  per-frame median spread: {np.nanmedian(depth, axis=(1, 2)).std():.4f}")
    print(f"  confidence   : mean {conf.mean():.3f}, >0.5 on {(conf > 0.5).mean() * 100:.1f}% of pixels")

    # A verdict, so this is not just numbers on a screen.
    ratio = residual.mean() / span
    print()
    if ratio < 0.05:
        print(f"VERDICT: pose track agrees with COLMAP to {ratio * 100:.2f}% of extent -- usable.")
    elif ratio < 0.15:
        print(f"VERDICT: {ratio * 100:.2f}% of extent -- marginal. Good enough for a preview, not for measurement.")
    else:
        print(f"VERDICT: {ratio * 100:.2f}% of extent -- does NOT agree with COLMAP. Do not build on this.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
