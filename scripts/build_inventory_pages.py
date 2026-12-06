#!/usr/bin/env python3
'''Regenerate only inventory pages and product discovery metadata.'''
import argparse
import re
import xml.etree.ElementTree as ET
from pathlib import Path
import build_seo as base
import build_seo_integrated as integrated
import postprocess_seo_integration as post
import wire_product_descriptions as descriptions
import patch_product_gallery as gallery
import clean_product_pages as clean


def build(catalog_path: Path) -> None:
    products = base.fetch_catalog(catalog_path)
    ids = [int(p['item_id']) for p in products]
    slugs = [p['slug'] for p in products]
    if len(ids) != len(set(ids)) or len(slugs) != len(set(slugs)):
        raise RuntimeError('Duplicate catalog identity; refusing to publish.')
    if any(not re.fullmatch(r'[a-z0-9-]+', slug) for slug in slugs):
        raise RuntimeError('Invalid catalog slug; refusing to publish.')
    previous_html = {
        path.name: path.read_bytes() for path in base.PRODUCTS_DIR.glob('*.html')
    }
    urls = integrated.integrate_product_pages(products)
    post.patch_product_pages()
    for path in base.PRODUCTS_DIR.glob('*.html'):
        descriptions.patch_product_page(path)
        clean.clean_product_page(path)
    gallery.restore_product_script()
    gallery.patch_product_pages()
    # Preserve all non-product sitemap entries and their existing lastmod values.
    sitemap = base.ROOT / 'sitemap.xml'
    namespace = {'s': 'http://www.sitemaps.org/schemas/sitemap/0.9'}
    entries = []
    product_lastmod = {}
    for entry in ET.parse(sitemap).getroot().findall('s:url', namespace):
        loc = entry.findtext('s:loc', namespaces=namespace)
        lastmod = entry.findtext('s:lastmod', namespaces=namespace)
        if not loc:
            continue
        if loc.startswith(base.BASE_URL + '/products/'):
            product_lastmod[loc] = lastmod
        else:
            entries.append((loc, lastmod))
    for url in urls:
        name = url.rsplit('/', 1)[-1]
        unchanged = (base.PRODUCTS_DIR / name).read_bytes() == previous_html.get(name)
        entries.append((url, product_lastmod.get(url) if unchanged else base.TODAY))
    base.write_sitemap(entries)
    # Change only the product list in llms.txt; keep the owner's other copy intact.
    llms = base.ROOT / 'llms.txt'
    text = llms.read_text(encoding='utf-8')
    rows = []
    for product in products:
        name = base.compact_text(product.get('public_name'))
        description = base.compact_text(product.get('description') or product.get('short_description'))
        line = f'- [{name}]({base.product_url(product)})'
        rows.append(line + (': ' + description if description else ''))
    text, count = re.subn(r'(?s)(## Current product detail pages\n\n).*?(?=\n## |\Z)', lambda m: m.group(1) + '\n'.join(rows) + '\n', text, count=1)
    if count != 1:
        raise RuntimeError('Could not locate inventory section of llms.txt.')
    llms.write_text(text, encoding='utf-8')
    # No marketing/care guide/business page writes.
    assert len(list(base.PRODUCTS_DIR.glob('*.html'))) == len(products)
    print(f'Generated {len(products)} inventory detail pages.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--catalog-fixture', type=Path, required=True)
    build(parser.parse_args().catalog_fixture)
