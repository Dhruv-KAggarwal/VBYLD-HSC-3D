"""Estimates a whole 3D shape from one picture of one side of it.

    python complete_ai.py --picture cut.rgb --size 900 --weights DIR --out DIR

The picture is raw RGB, square, with the subject cut out on white. Writes
vertices.f32 and faces.u32. The three networks are loaded one after another and
in half precision, so a graphics card with 8 GB is enough.
"""

import argparse
import gc
import sys
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from transformers import Dinov2Model

sys.path.insert(0, str(Path(__file__).resolve().parent))
from triposg.inference_utils import hierarchical_extract_geometry  # noqa: E402
from triposg.models.autoencoders import TripoSGVAEModel  # noqa: E402
from triposg.models.transformers import TripoSGDiTModel  # noqa: E402

MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)
BOUNDS = (-1.005, -1.005, -1.005, 1.005, 1.005, 1.005)


def say(done, total, text):
    # Read by lib/reconstruct.mjs, which turns "image 3 of 50" into progress.
    print(f"image {done} of {total}: {text}", flush=True)


def free(device):
    gc.collect()
    if device.type == "cuda":
        torch.cuda.empty_cache()


def picture_tensor(path, size):
    """What the picture encoder was trained on: 256 pixels, middle 224."""
    pixels = np.fromfile(path, np.uint8).reshape(size, size, 3)
    small = Image.fromarray(pixels).resize((256, 256), Image.Resampling.BICUBIC).crop((16, 16, 240, 240))
    values = (np.asarray(small, np.float32) / 255 - MEAN) / STD
    return torch.from_numpy(values.transpose(2, 0, 1))[None]


@torch.inference_mode()
def shape_of(picture, weights, device, dtype, steps, guidance, tokens, seed, depth):
    total = steps + 4
    say(1, total, "reading the picture")
    encoder = Dinov2Model.from_pretrained(weights / "image_encoder_dinov2", torch_dtype=dtype).to(device, dtype).eval()
    seen = encoder(picture.to(device, dtype)).last_hidden_state
    del encoder
    free(device)

    say(2, total, "loading the shape model")
    network = TripoSGDiTModel.from_pretrained(weights / "transformer", torch_dtype=dtype, low_cpu_mem_usage=True).to(device, dtype).eval()
    # Two answers are computed at once, with and without the picture, and the
    # difference between them is what guidance strengthens.
    condition = torch.cat([torch.zeros_like(seen), seen])
    noise = torch.Generator(device=device).manual_seed(seed)
    latents = torch.randn((1, tokens, network.config.in_channels), generator=noise, device=device, dtype=dtype)
    for i in range(steps):
        # From pure noise (1) to the shape (0) in even steps. The network answers
        # with the direction from noise to shape, so each step adds it.
        when = torch.full((2,), 1000 * (1 - i / steps), device=device, dtype=torch.float32)
        without, with_picture = network(
            torch.cat([latents] * 2), when, encoder_hidden_states=condition, return_dict=False,
        )[0].float().chunk(2)
        latents = (latents.float() + (without + guidance * (with_picture - without)) / steps).to(dtype)
        say(i + 3, total, "working out the shape")
    del network, condition
    free(device)

    decoder = TripoSGVAEModel.from_pretrained(weights / "vae", torch_dtype=dtype).to(device, dtype).eval()
    say(total - 1, total, "writing the surface")
    ((vertices, faces),) = hierarchical_extract_geometry(
        lambda points: decoder.decode(latents, sampled_points=points).sample,
        device, bounds=BOUNDS, dense_octree_depth=depth - 1, hierarchical_octree_depth=depth,
    )
    if vertices is None or not len(faces):
        raise SystemExit("The model found no shape in this picture.")
    say(total, total, "done")
    return vertices, faces


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--picture", type=Path, required=True)
    parser.add_argument("--size", type=int, required=True)
    parser.add_argument("--weights", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--steps", type=int, default=50)
    parser.add_argument("--guidance", type=float, default=7.0)
    parser.add_argument("--tokens", type=int, default=2048)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--depth", type=int, default=9, help="surface grid is 2^depth")
    parser.add_argument("--device", default="cuda")
    args = parser.parse_args()
    if args.device == "cuda" and not torch.cuda.is_available():
        raise SystemExit("This step needs an NVIDIA graphics card with a current driver.")
    device = torch.device(args.device)
    dtype = torch.float16 if device.type == "cuda" else torch.float32
    vertices, faces = shape_of(
        picture_tensor(args.picture, args.size), args.weights, device, dtype,
        args.steps, args.guidance, args.tokens, args.seed, args.depth,
    )
    vertices.astype("<f4").tofile(args.out / "vertices.f32")
    faces.astype("<u4").tofile(args.out / "faces.u32")
    print(f"{len(vertices)} vertices, {len(faces)} faces", flush=True)


if __name__ == "__main__":
    main()
