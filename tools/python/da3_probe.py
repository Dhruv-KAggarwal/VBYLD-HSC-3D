"""
Measure DA3-BASE on real frames from this project, on this machine.

This is the go/no-go gate for the fast path. DA3-BASE is the largest
Apache-2.0 checkpoint that also predicts camera pose (LARGE and GIANT are
CC BY-NC 4.0 and cannot ship in a product), but its accuracy is not published
-- the paper benchmarks LARGE. So measure it here rather than trust it.

Reports wall-clock per stage and peak VRAM, because the budget is 20 seconds
end to end on an 8 GB card and VRAM is what caps the frame count.
"""

import argparse
import json
import sys
import time
from pathlib import Path

import torch
from PIL import Image


def load_model(repo: str, device: str):
    from huggingface_hub import hf_hub_download
    from safetensors.torch import load_file
    from depth_anything_3.cfg import create_object

    t0 = time.perf_counter()
    config_path = hf_hub_download(repo, "config.json")
    weights_path = hf_hub_download(repo, "model.safetensors")
    fetched = time.perf_counter() - t0

    with open(config_path, "r", encoding="utf-8") as handle:
        config = json.load(handle)

    t0 = time.perf_counter()
    model = create_object(config["config"])
    state = load_file(weights_path)
    # The checkpoint stores every tensor under a "model." prefix that the
    # module tree does not have. Loading it as-is matches NOTHING: with
    # strict=False that is silent, the forward pass still runs, and every
    # number it returns is from random initialisation. Strip it, then insist
    # the result actually matched.
    state = {(k[len("model."):] if k.startswith("model.") else k): v for k, v in state.items()}
    missing, unexpected = model.load_state_dict(state, strict=False)
    if unexpected:
        raise SystemExit(f"{len(unexpected)} unexpected keys; refusing to run on a half-loaded model: {unexpected[:5]}")
    # The only tolerated gap is the auxiliary head, which feeds the "aux"
    # output and not depth, confidence or pose.
    unexplained = [k for k in missing if "output_conv2_aux" not in k]
    if unexplained:
        raise SystemExit(f"{len(unexplained)} unexplained missing keys: {unexplained[:5]}")
    model = model.to(device).eval()
    built = time.perf_counter() - t0

    params = sum(p.numel() for p in model.parameters())
    return model, {
        "fetch_s": round(fetched, 2),
        "build_s": round(built, 2),
        "params_m": round(params / 1e6, 1),
        "missing_keys": len(missing),
        "unexpected_keys": len(unexpected),
        "weights_mb": round(Path(weights_path).stat().st_size / 1048576, 1),
    }


PATCH = 14  # DINOv2 patch size: both input dimensions must be a multiple of it.

# The model expects ImageNet-normalised input, not raw [0,1] RGB. api.py
# de-normalises its stored copies with exactly these constants, which is the
# proof of what went in. Feeding [0,1] runs happily and returns plausible,
# wrong geometry -- it cost two bad measurements here before being spotted.
IMAGENET_MEAN = (0.485, 0.456, 0.406)
IMAGENET_STD = (0.229, 0.224, 0.225)


def load_frames(folder: Path, count: int, size: int, spread: bool = True):
    """
    Frames as a (N, 3, H, W) tensor, aspect ratio preserved.

    Two things here are load-bearing, and both were wrong in the first
    measurement of this model:

    - Resizing a 16:9 frame into a square squashes the image and makes the true
      intrinsics a lie, which wrecks pose estimation specifically. The long edge
      is matched to "size" and the short edge derived, each rounded to PATCH.
    - Taking the first N frames samples a couple of seconds of flight, giving a
      tiny baseline. The fast path takes keyframes across the whole flight, so
      the measurement has to as well, or it tests something nobody will run.
    """
    paths = sorted(folder.glob("*.jpg"))
    if not paths:
        raise SystemExit(f"no .jpg frames in {folder}")
    if spread and len(paths) > count:
        step = len(paths) / count
        paths = [paths[min(len(paths) - 1, int(i * step))] for i in range(count)]
    else:
        paths = paths[:count]

    with Image.open(paths[0]) as probe:
        source_w, source_h = probe.size
    if source_w >= source_h:
        width = max(PATCH, round(size / PATCH) * PATCH)
        height = max(PATCH, round(size / (source_w / source_h) / PATCH) * PATCH)
    else:
        height = max(PATCH, round(size / PATCH) * PATCH)
        width = max(PATCH, round(size / (source_h / source_w) / PATCH) * PATCH)

    mean = torch.tensor(IMAGENET_MEAN).view(3, 1, 1)
    std = torch.tensor(IMAGENET_STD).view(3, 1, 1)
    tensors = []
    for path in paths:
        image = Image.open(path).convert("RGB").resize((width, height), Image.BICUBIC)
        array = torch.frombuffer(bytearray(image.tobytes()), dtype=torch.uint8)
        array = array.view(height, width, 3).permute(2, 0, 1).float() / 255.0
        tensors.append((array - mean) / std)
    return torch.stack(tensors), [p.name for p in paths], (width, height)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--frames", required=True, help="folder of extracted frames")
    parser.add_argument("--count", type=int, default=16)
    parser.add_argument("--size", type=int, default=518)
    parser.add_argument("--repo", default="depth-anything/DA3-BASE")
    parser.add_argument("--fp16", action="store_true")
    parser.add_argument("--consecutive", action="store_true", help="take the first N frames instead of spreading them")
    parser.add_argument("--out", default=None, help="write predictions here as .npz")
    args = parser.parse_args()

    device = "cuda" if torch.cuda.is_available() else "cpu"
    if device == "cpu":
        print("WARNING: no CUDA device; timings below are meaningless for the budget")

    model, info = load_model(args.repo, device)
    print(f"model: {args.repo}")
    for key, value in info.items():
        print(f"  {key}: {value}")
    if info["missing_keys"]:
        print(f"  !! {info['missing_keys']} missing keys -- the config and weights disagree")

    images, names, (width, height) = load_frames(Path(args.frames), args.count, args.size, spread=not args.consecutive)
    sampling = "consecutive" if args.consecutive else "spread across the flight"
    print(f"frames: {len(names)} at {width}x{height}, {sampling} ({names[0]} .. {names[-1]})")

    images = images.unsqueeze(0).to(device)  # (B=1, N, 3, H, W)
    dtype = torch.float16 if args.fp16 else torch.float32
    if args.fp16:
        model = model.half()
        images = images.half()

    torch.cuda.reset_peak_memory_stats() if device == "cuda" else None

    # One warm-up pass: the first call pays CUDA context and kernel autotune,
    # which the installed app pays once at startup, not per reconstruction.
    with torch.no_grad():
        t0 = time.perf_counter()
        _ = model(images)
        if device == "cuda":
            torch.cuda.synchronize()
        warm = time.perf_counter() - t0

        t0 = time.perf_counter()
        output = model(images)
        if device == "cuda":
            torch.cuda.synchronize()
        inference = time.perf_counter() - t0

    peak_mb = torch.cuda.max_memory_allocated() / 1048576 if device == "cuda" else 0
    print(f"  warm-up pass : {warm:.2f}s")
    print(f"  inference    : {inference:.2f}s  ({inference / len(names) * 1000:.0f} ms/frame)")
    print(f"  peak VRAM    : {peak_mb:.0f} MB of 8188 MB")
    print(f"  dtype        : {dtype}")

    print("outputs:")
    for key, value in output.items():
        if isinstance(value, torch.Tensor):
            print(f"  {key}: {tuple(value.shape)} {value.dtype}")
        else:
            print(f"  {key}: {type(value).__name__}")

    if args.out:
        import numpy as np
        payload = {k: v.float().cpu().numpy() for k, v in output.items() if isinstance(v, torch.Tensor)}
        payload["frame_names"] = np.array(names)
        np.savez_compressed(args.out, **payload)
        print(f"wrote {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
