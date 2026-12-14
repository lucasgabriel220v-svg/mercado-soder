"""Build crawlable WhatsApp preview pages from the public storefront document."""

import argparse
import base64
from html import escape
import io
import json
from pathlib import Path
import re
import shutil
from urllib.parse import urlencode, urljoin, urlsplit
from urllib.request import urlopen

from PIL import Image, ImageOps, UnidentifiedImageError

PROJECT_ROOT = Path(__file__).resolve().parent.parent
FIRESTORE_URL = 'https://firestore.googleapis.com/v1/projects/mercado-soder/databases/(default)/documents/site/storefront'
PUBLIC_URL = 'https://lucasgabriel220v-svg.github.io/mercado-soder/'
PUBLIC_FILES = (
    'index.html', '404.html', 'sitemap.xml', 'storefront-admin.js', 'promotion-lists.js', 'product-image-search.js',
    'offer-notifications.js', 'offer-notification-worker.js', 'offer-push-config.js',
    'site-share.js', 'vendor/qrcode-generator.mjs', 'vendor/qrcode-generator-LICENSE.txt', 'store-hours.mjs', 'offer-comparison.mjs', 'site-analytics.js', 'site-analytics-config.js', 'functions/offer-changes.mjs',
)
SAFE_STORE = re.compile(r'loja-[a-z0-9-]{1,48}\Z')
SAFE_OFFER = re.compile(r'oferta-[a-z0-9-]{1,48}\Z')
DATA_IMAGE = re.compile(r'data:image/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)\Z')
LOCAL_IMAGE = re.compile(r'\./images/[a-z0-9-]+\.(?:webp|jpe?g|png)\Z')


def read_catalog(snapshot):
    if snapshot:
        document = json.loads(snapshot.read_text(encoding='utf-8'))
    else:
        with urlopen(FIRESTORE_URL, timeout=20) as response:
            document = json.load(response)
    return json.loads(document['fields']['content']['stringValue'])


def money(price):
    formatted = f'{float(price):,.2f}'.translate(str.maketrans(',.', '.,'))
    return 'R$ ' + formatted


def copy_public_site(output):
    for name in PUBLIC_FILES:
        target = output / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(PROJECT_ROOT / name, target)
    shutil.copytree(PROJECT_ROOT / 'images', output / 'images', dirs_exist_ok=True)


def visible_offers(catalog):
    stores = [catalog, *catalog.get('branches', [])]
    count = catalog.get('storeCount')
    if type(count) is int and count >= 0:
        stores = stores[:count]
    for store_index, store in enumerate(stores):
        if not store.get('visible', store_index == 0):
            continue
        store_id = store.get('storeId', '')
        if not SAFE_STORE.fullmatch(store_id):
            store_id = 'loja-' + str(store_index + 1)
        store_name = store.get('storeName') or ('Menino Deus' if store_index == 0 else f'Loja {store_index + 1}')
        note = store.get('copy', {}).get('productNote', '')
        for index, product in enumerate(store.get('products', [])):
            if product.get('hidden') is True:
                continue
            offer_id = product.get('offerId', '')
            if not SAFE_OFFER.fullmatch(offer_id):
                offer_id = 'oferta-' + str(index + 1)
            offer_note = '' if product.get('noDate') is True else note
            yield store_id, offer_id, store_name, offer_note, product


def make_image(product, page, base_url):
    credit = product.get('imageCredit')
    if credit and not re.fullmatch(r'CC0(?: 1\.0)?|public domain|domínio público', credit.get('license', ''), re.I):
        return ''
    value = product.get('img', '')
    embedded = DATA_IMAGE.fullmatch(value)
    local = LOCAL_IMAGE.fullmatch(value)
    if embedded or local:
        try:
            source = io.BytesIO(base64.b64decode(embedded[1], validate=True)) if embedded else PROJECT_ROOT / value[2:]
            with Image.open(source) as image:
                image = ImageOps.exif_transpose(image)
                image.thumbnail((1200, 900))
                rgba = image.convert('RGBA')
                background = Image.new('RGB', rgba.size, '#fffdf8')
                background.paste(rgba, mask=rgba.getchannel('A'))
                background.save(page / 'foto.jpg', 'JPEG', quality=85, optimize=True)
            return urljoin(base_url, 'foto.jpg')
        except (OSError, ValueError, UnidentifiedImageError, Image.DecompressionBombError):
            return ''
    parsed = urlsplit(value)
    if parsed.scheme == 'https' and parsed.hostname and not parsed.username and not parsed.password:
        return value
    return ''


def render_offer(output, store_id, offer_id, store_name, note, product):
    path = f'ofertas/{store_id}/{offer_id}/'
    page = output / path
    page.mkdir(parents=True, exist_ok=True)
    url = urljoin(PUBLIC_URL, path)
    target = '../../../?' + urlencode({'loja': store_id, 'oferta': offer_id})
    image = make_image(product, page, url)
    title = f"{product['name']} | Mercado Soder Ofertas"
    description = ' · '.join(filter(None, [f"{money(product['price'])} / {product['unit']}", store_name, note]))
    fields = {
        'og:title': title, 'og:description': description, 'og:type': 'website',
        'og:url': url, 'og:site_name': 'Mercado Soder Ofertas', 'og:locale': 'pt_BR',
    }
    if image:
        fields['og:image'] = image
        fields['og:image:alt'] = product['name']
    tags = '\n'.join(f'<meta property="{key}" content="{escape(value, quote=True)}">' for key, value in fields.items())
    body = f"""<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,follow">
<title>{escape(title)}</title>
{tags}
</head>
<body>
<p><a id="open" href="{escape(target, quote=True)}">Ver {escape(product['name'])} no Mercado Soder</a></p>
<script>location.replace(document.getElementById('open').href);</script>
</body>
</html>
"""
    (page / 'index.html').write_text(body, encoding='utf-8')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--snapshot', type=Path)
    args = parser.parse_args()
    if args.output.resolve() == PROJECT_ROOT:
        parser.error('Use uma pasta de saída separada do código-fonte.')
    catalog = read_catalog(args.snapshot)
    copy_public_site(args.output)
    previews = args.output / 'ofertas'
    if previews.exists():
        shutil.rmtree(previews)
    count = 0
    for offer in visible_offers(catalog):
        render_offer(args.output, *offer)
        count += 1
    print(f'Previews de ofertas visíveis: {count}')


if __name__ == '__main__':
    main()
