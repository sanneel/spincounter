# Light pictures for the site (Pillow 11.3 or newer):
#   python art/cases/web.py
# Cases: <id>.webp is the full picture of an open case page; <id>-sm.avif is the one on cards, buttons and the menu.
# Skins and backgrounds: any .webp left there becomes an .avif of the same size, and the .webp goes.
import glob, os
from PIL import Image

ASSETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'assets')

def save(image, path, quality):
    image.save(path, 'AVIF', quality=quality, speed=3)

for path in sorted(glob.glob(os.path.join(ASSETS, 'cases', '*.webp'))):
    image = Image.open(path)
    if image.size == (828, 601):
        save(image.resize((400, 290), Image.LANCZOS), path[:-5] + '-sm.avif', 62)
    elif 'edge' not in os.path.basename(path):
        save(image, path[:-5] + '.avif', 55)
        os.remove(path)
for path in glob.glob(os.path.join(ASSETS, 'skins', '*.webp')):
    save(Image.open(path), path[:-5] + '.avif', 60)
    os.remove(path)
