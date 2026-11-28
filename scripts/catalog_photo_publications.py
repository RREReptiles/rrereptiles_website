"""Read saved galleries and avoid launching a build when the revision matches."""

import argparse
import json
import re
from pathlib import Path
from urllib.error import HTTPError

import build_seo

REVISION_PATH = build_seo.SHOP_DIR / "product-photo-revision.txt"


def fetch_publications(*, revision_only: bool):
    payload = build_seo.fetch_storefront_rpc(
        "get_storefront_photo_publications", {"p_revision_only": revision_only}
    )
    if not isinstance(payload, dict) or not re.fullmatch(
        r"[0-9a-f]{32}", str(payload.get("revision", ""))
    ):
        raise RuntimeError("Missing or invalid saved photo revision.")
    return payload


def catalog_with_saved_photos(catalog, photos):
    if not isinstance(photos, dict) or any(
        not isinstance(urls, list) or any(not isinstance(url, str) for url in urls)
        for urls in photos.values()
    ):
        raise RuntimeError("Missing or invalid saved photo galleries.")
    result = []
    for product in catalog:
        item_id = str(product["item_id"])
        urls = photos.get(item_id, [])
        approved = {**product, "image_url": next(iter(urls), None), "image_urls": urls}
        if item_id in photos and not urls:
            approved["photo_gallery_cleared"] = True
        result.append(approved)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--catalog", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--revision-output", type=Path)
    args = parser.parse_args()
    if not args.check and not (args.catalog and args.output and args.revision_output):
        parser.error("Specify --check or all three output preparation arguments.")

    try:
        publications = fetch_publications(revision_only=args.check)
    except RuntimeError as error:
        cause = error.__cause__
        if isinstance(cause, HTTPError) and cause.code == 402:
            print("Supabase returned HTTP 402. Keeping the current photos.")
            return 42
        raise

    revision = publications["revision"]
    if args.check:
        if REVISION_PATH.is_file() and REVISION_PATH.read_text(encoding="utf-8").strip() == revision:
            print("Saved photo revision is already built.")
            return 3
        print("Saved photo revision needs a build.")
        return 0

    catalog = build_seo.fetch_catalog(args.catalog)
    approved = catalog_with_saved_photos(catalog, publications.get("photos"))
    args.output.write_text(json.dumps(approved), encoding="utf-8")
    args.revision_output.write_text(revision + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
