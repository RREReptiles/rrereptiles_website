"""Build website-hosted thumbnails from local or public catalog photos."""

import argparse
import hashlib
import io
import json
import re
import tempfile
import urllib.request
from pathlib import Path
from urllib.parse import unquote, urlparse

from PIL import Image, ImageOps

import build_seo


ROOT = Path(__file__).resolve().parents[1]
PRODUCTS = ROOT / "products"
OUTPUT = ROOT / "images" / "product-thumbnails"
MANIFEST = ROOT / "shop" / "product-thumbnails.json"
VARIANTS = {"card": 480, "detail": 960}
PLACEHOLDER = "/images/Logo.svg"
MAX_SOURCE_BYTES = 10 * 1024 * 1024
CATALOG_FILENAME = re.compile(r"catalog-[a-f0-9]{64}-(480|960)\.webp")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


def save_variant(image, size, target):
    resized = image.copy()
    resized.thumbnail((size, size), Image.Resampling.LANCZOS)
    resized.save(target, "WEBP", quality=76, method=3)


def oriented_image(original):
    image = ImageOps.exif_transpose(original)
    return image if image.mode in {"RGB", "RGBA"} else image.convert("RGBA")


def read_manifest():
    if not MANIFEST.exists():
        return {}
    return json.loads(MANIFEST.read_text(encoding="utf-8"))


def write_manifest(manifest):
    temporary = MANIFEST.with_suffix(".json.tmp")
    temporary.write_text(
        json.dumps(manifest, sort_keys=True, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    temporary.replace(MANIFEST)


def website_entries(manifest):
    return {
        item_id: entry.get("website", entry)
        for item_id, entry in manifest.items()
        if "website" in entry or "source" in entry
    }


def is_placeholder(source_url: str) -> bool:
    return unquote(urlparse(source_url).path).lower() in {
        "/images/logo.svg", "/images/logo letters.png"
    }


def product_source(page: Path, previous: dict):
    text = page.read_text(encoding="utf-8")
    item = re.search(r'data-storefront-item-id="(\d+)"', text)
    if not item:
        return None
    saved = previous.get(item.group(1), {}).get("source")
    image = re.search(r'<meta property="og:image" content="([^"]+)"', text)
    source_url = saved or (image.group(1) if image else "")
    if is_placeholder(source_url):
        return None
    parsed = urlparse(source_url)
    if parsed.hostname not in {None, "rrereptiles.com", "www.rrereptiles.com"}:
        return None
    source = (ROOT / unquote(parsed.path).lstrip("/")).resolve()
    if ROOT / "images" not in source.parents or not source.is_file() or OUTPUT in source.parents:
        return None
    return item.group(1), source, parsed.path


def build_local_thumbnails(previous):
    OUTPUT.mkdir(parents=True, exist_ok=True)
    manifest = {}
    previous_local = website_entries(previous)
    source_bytes = 0
    output_bytes = 0
    for page in sorted(PRODUCTS.glob("*.html")):
        found = product_source(page, previous_local)
        if found is None:
            # Preserve already-published optimized variants when a large source
            # image has been retired. Future reuploads at its original path
            # will still regenerate those variants on the next build.
            item = re.search(
                r'data-storefront-item-id="(\d+)"',
                page.read_text(encoding="utf-8"),
            )
            saved = previous_local.get(item.group(1)) if item else None
            if isinstance(saved, dict):
                if is_placeholder(saved.get("source", "")):
                    continue
                paths = [
                    (ROOT / unquote(urlparse(saved[label]).path).lstrip("/")).resolve()
                    for label in ("card", "detail")
                    if isinstance(saved.get(label), str)
                ]
                if len(paths) == 2 and all(
                    OUTPUT in path.parents and path.is_file() for path in paths
                ):
                    manifest[item.group(1)] = saved
            continue
        item_id, source, source_path = found
        if item_id in manifest:
            continue
        try:
            with Image.open(source) as original:
                image = oriented_image(original)
                variants = {}
                for label, size in VARIANTS.items():
                    target = OUTPUT / f"{item_id}-{size}.webp"
                    save_variant(image, size, target)
                    variants[label] = f"/images/product-thumbnails/{target.name}?v=20261012-egress-2"
                    output_bytes += target.stat().st_size
                source_bytes += source.stat().st_size
                manifest[item_id] = {**variants, "source": source_path}
        except (OSError, ValueError) as error:
            print(f"Skipping {page.name}: {error}")
    for item_id, entry in previous.items():
        if "gallery" in entry:
            local = manifest.get(item_id)
            manifest[item_id] = {key: value for key, value in entry.items() if key != "website"}
            if local:
                manifest[item_id]["website"] = local
    write_manifest(manifest)
    print(f"{len(manifest)} products: {source_bytes:,} source bytes -> {output_bytes:,} thumbnail bytes")


def public_item_photo(url, storage_origin, item_id):
    parsed = urlparse(url)
    path = unquote(parsed.path)
    return (
        parsed.scheme == "https"
        and parsed.netloc == storage_origin
        and not (parsed.query or parsed.fragment)
        and re.fullmatch(
            rf"/storage/v1/object/public/[\w-]+/items/{item_id}/[\w./-]+", path
        ) is not None
        and set(path.split("/")).isdisjoint({".", ".."})
    )


def copy_catalog_photo(url, opener, staging):
    # The URL identifies an immutable upload. Its digest lets later builds
    # reuse both sizes without contacting Storage or publishing the source URL.
    digest = hashlib.sha256(url.encode("utf-8")).hexdigest()
    files = {label: f"catalog-{digest}-{size}.webp" for label, size in VARIANTS.items()}
    urls = {label: f"/images/product-thumbnails/{name}" for label, name in files.items()}
    if all((OUTPUT / name).is_file() or (staging / name).is_file() for name in files.values()):
        return urls, 0

    with opener.open(url, timeout=20) as response:
        data = response.read(MAX_SOURCE_BYTES + 1)
    if len(data) > MAX_SOURCE_BYTES:
        raise ValueError("Catalog photo exceeds the source size limit")
    with Image.open(io.BytesIO(data)) as original:
        image = oriented_image(original)
        for label, size in VARIANTS.items():
            save_variant(image, size, staging / files[label])
    return urls, len(data)


def import_catalog_photos(catalog, previous, storage_origin):
    local_entries = website_entries(previous)
    manifest = {}
    active_files = set()
    downloaded = source_bytes = 0
    opener = urllib.request.build_opener(NoRedirect())
    OUTPUT.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(dir=OUTPUT) as staging:
        staging = Path(staging)
        for product in catalog:
            item_id = str(product["item_id"])
            if not item_id.isdecimal() or not isinstance(product["image_urls"], list):
                raise ValueError("Unexpected item ID or image list in the public catalog")
            local = local_entries.get(item_id)
            if product.get("photo_gallery_cleared") is True:
                manifest[item_id] = {"card": PLACEHOLDER, "detail": PLACEHOLDER, "gallery": []}
                if local:
                    manifest[item_id]["website"] = local
                continue
            urls = [product.get("image_url"), *product["image_urls"]]
            urls = list(dict.fromkeys(url for url in urls if url))
            if not any(public_item_photo(url, storage_origin, item_id) for url in urls):
                if local and any(urlparse(url).netloc in {"", "rrereptiles.com", "www.rrereptiles.com"} and unquote(urlparse(url).path) == unquote(urlparse(local.get("source", "")).path) for url in urls):
                    manifest[item_id] = local
                continue

            gallery = []
            for url in urls:
                if public_item_photo(url, storage_origin, item_id):
                    try:
                        variants, size = copy_catalog_photo(url, opener, staging)
                    except (OSError, ValueError) as error:
                        raise RuntimeError(f"Could not import a photo for item {item_id}") from error
                    downloaded += bool(size)
                    source_bytes += size
                    active_files.update(Path(path).name for path in variants.values())
                    gallery.append(variants)
                elif local:
                    parsed = urlparse(url)
                    if parsed.netloc in {"", "rrereptiles.com", "www.rrereptiles.com"} and (
                        unquote(parsed.path) == unquote(local["source"])
                    ):
                        gallery.append({label: local[label] for label in VARIANTS})

            manifest[item_id] = {**gallery[0], "gallery": gallery}
            if local:
                manifest[item_id]["website"] = local

        for staged in staging.iterdir():
            staged.replace(OUTPUT / staged.name)
        write_manifest(manifest)
        for path in OUTPUT.glob("catalog-*.webp"):
            if CATALOG_FILENAME.fullmatch(path.name) and path.name not in active_files:
                path.unlink()

    print(f"Imported {downloaded} new catalog photos ({source_bytes:,} source bytes).")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--catalog-fixture", type=Path)
    parser.add_argument(
        "--allow-empty-catalog", action="store_true",
        help="Allow an empty fixture from a verified complete catalog snapshot.",
    )
    args = parser.parse_args()
    previous = read_manifest()
    if args.catalog_fixture:
        catalog = build_seo.fetch_catalog(args.catalog_fixture)
        if not catalog and not args.allow_empty_catalog:
            raise RuntimeError("The public catalog is empty. Existing photos were retained.")
        storage_origin = urlparse(build_seo.read_storefront_config()[0]).netloc
        import_catalog_photos(catalog, previous, storage_origin)
    else:
        build_local_thumbnails(previous)


if __name__ == "__main__":
    main()
