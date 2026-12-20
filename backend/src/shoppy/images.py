"""Image processing (docs/PLAN.md decisions): strip metadata, auto-rotate, re-encode to WebP."""

import io
from dataclasses import dataclass

from PIL import Image, ImageOps, UnidentifiedImageError

MAX_BYTES = 10 * 1024 * 1024
MAX_PIXELS = 60_000_000  # refuse decompression bombs before decoding
FULL_EDGE = 1600
THUMB_EDGE = 256

Image.MAX_IMAGE_PIXELS = MAX_PIXELS


class InvalidImage(Exception):
    pass


@dataclass
class Processed:
    full: bytes
    thumb: bytes
    width: int
    height: int


def _encode(img: Image.Image, edge: int, quality: int) -> tuple[bytes, tuple[int, int]]:
    copy = img.copy()
    copy.thumbnail((edge, edge), Image.Resampling.LANCZOS)
    out = io.BytesIO()
    # Saving without `exif=` drops all metadata, including GPS.
    copy.save(out, format="WEBP", quality=quality, method=4)
    return out.getvalue(), copy.size


def process(data: bytes) -> Processed:
    try:
        with Image.open(io.BytesIO(data)) as probe:
            if probe.width * probe.height > MAX_PIXELS:  # Pillow only warns up to 2x its limit
                raise InvalidImage("too many pixels")
            probe.verify()
        with Image.open(io.BytesIO(data)) as img:
            img = ImageOps.exif_transpose(img)  # bake the camera rotation into the pixels
            img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
            full, size = _encode(img, FULL_EDGE, 82)
            thumb, _ = _encode(img, THUMB_EDGE, 78)
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, ValueError) as e:
        raise InvalidImage(str(e)) from e
    return Processed(full=full, thumb=thumb, width=size[0], height=size[1])
