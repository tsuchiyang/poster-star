import json
import sys

from PIL import Image

with Image.open(sys.argv[1]) as image:
    image.load()
    if image.width * image.height > 80_000_000:
        raise ValueError("Excessive image dimensions")
    print(json.dumps({"width": image.width, "height": image.height,
                      "format": image.format, "decoder": "Pillow", "decoded": True}))
