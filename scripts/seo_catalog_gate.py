"""Validate and version inventory input before a site build can replace it."""
import argparse
import json
import re
import urllib.error
from pathlib import Path

import build_seo

MANIFEST = build_seo.SHOP_DIR / "catalog-publish.json"


def read_revision(payload: dict) -> str:
    revision = payload.get("revision") if isinstance(payload, dict) else None
    if not isinstance(revision, str) or re.fullmatch(r"[0-9a-f]{32}", revision) is None:
        raise RuntimeError("Missing or invalid public catalog revision.")
    return revision


def prepare_snapshot(payload: dict) -> tuple[list[dict], dict]:
    revision = read_revision(payload)
    products = payload.get("products")
    count = payload.get("product_count")
    if payload.get("complete") is not True or type(count) is not int or not isinstance(products, list) or count != len(products):
        raise RuntimeError("Incomplete catalog snapshot. Existing pages were retained.")

    ids = set()
    slugs = set()
    for product in products:
        if not isinstance(product, dict):
            raise RuntimeError("Invalid catalog product row.")
        item_id, slug = product.get("item_id"), product.get("slug")
        if (type(item_id) is not int or item_id <= 0 or not isinstance(slug, str)
                or re.fullmatch(r"[a-z0-9-]+", slug) is None or item_id in ids or slug in slugs):
            raise RuntimeError("Invalid or duplicate catalog product identity.")
        ids.add(item_id)
        slugs.add(slug)

    return products, {"revision": revision, "product_count": count, "slugs": sorted(slugs)}


def revision_only() -> str:
    return read_revision(build_seo.fetch_storefront_rpc("get_storefront_publish_catalog", {"p_revision_only": True}))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify", type=Path)
    parser.add_argument("--manifest", type=Path)
    args = parser.parse_args()
    if args.output and not args.manifest:
        parser.error("--output requires --manifest")

    try:
        if args.check:
            revision = revision_only()
            if MANIFEST.is_file() and read_revision(json.loads(MANIFEST.read_text(encoding="utf-8"))) == revision:
                print("Public catalog revision is already generated.")
                return 3
            return 0
        if args.verify:
            expected = read_revision(json.loads(args.verify.read_text(encoding="utf-8")))
            if revision_only() != expected:
                print("Public catalog changed during generation. Retaining the previous release.")
                return 3
            return 0
        products, manifest = prepare_snapshot(build_seo.fetch_storefront_rpc("get_storefront_publish_catalog", {}))
    except RuntimeError as error:
        cause = error.__cause__
        if isinstance(cause, urllib.error.HTTPError) and cause.code in (402, 404):
            print(f"Catalog publishing is unavailable (HTTP {cause.code}). Retaining the previous release.")
            return 42
        raise

    args.output.write_text(json.dumps(products, ensure_ascii=False), encoding="utf-8")
    args.manifest.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
