import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import build_inventory_pages as inventory
import build_seo as seo
import seo_catalog_gate as gate


class CatalogSnapshotTest(unittest.TestCase):
    def setUp(self):
        self.payload = {
            "revision": "1" * 32,
            "complete": True,
            "product_count": 2,
            "products": [
                {"item_id": 13, "slug": "example-z"},
                {"item_id": 24, "slug": "example-a"},
            ],
        }

    def test_manifest_contains_only_public_release_identity(self):
        products, manifest = gate.prepare_snapshot(self.payload)
        self.assertEqual(products, self.payload["products"])
        self.assertEqual(manifest, {
            "revision": "1" * 32, "product_count": 2, "slugs": ["example-a", "example-z"],
        })

    def test_invalid_and_partial_snapshots_are_rejected(self):
        for patch_values in (
            {"revision": "wrong"}, {"complete": False}, {"product_count": 3}, {"products": []},
            {"products": [{"item_id": 13, "slug": "example-a"}, {"item_id": 13, "slug": "example-z"}]},
            {"products": [{"item_id": 13, "slug": "example-a"}, {"item_id": 24, "slug": "example-a"}]},
        ):
            with self.subTest(patch_values=patch_values), self.assertRaises(RuntimeError):
                gate.prepare_snapshot({**self.payload, **patch_values})

    def test_authoritative_empty_catalog_clears_only_inventory(self):
        products, manifest = gate.prepare_snapshot({**self.payload, "product_count": 0, "products": []})
        self.assertEqual(manifest["slugs"], [])
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        details = root / "products"
        with (
            patch.multiple(seo, ROOT=root, PRODUCTS_DIR=details),
            patch.object(inventory.post, "PRODUCTS_DIR", details),
            patch.multiple(inventory.gallery, PRODUCTS_DIR=details, PRODUCT_PAGE_JS=root / "detail.js"),
        ):
            seo.write_product_pages([{"item_id": 13, "slug": "example-z", "price": 4}])
            guide = f"{seo.BASE_URL}/care-guides/example.html"
            seo.write_sitemap([(guide, "2026-11-28"), (f"{seo.BASE_URL}/products/example-z.html", None)])
            llms = root / "llms.txt"
            llms.write_text("## Current product detail pages\n\nExample\n\n## Care\n\nGuide\n", encoding="utf-8")
            fixture = root / "catalog.json"
            fixture.write_text(json.dumps(products), encoding="utf-8")
            inventory.build(fixture)
            self.assertEqual(list(details.glob("*.html")), [])
            sitemap = (root / "sitemap.xml").read_text(encoding="utf-8")
            self.assertNotIn("example-z.html", sitemap)
            self.assertIn(guide, sitemap)
            self.assertIn("2026-11-28", sitemap)
            self.assertIn("## Care\n\nGuide", llms.read_text(encoding="utf-8"))

    def test_moved_revision_retains_the_previous_release(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        manifest = root / "manifest.json"
        manifest.write_text(json.dumps({"revision": "1" * 32}), encoding="utf-8")
        with (
            patch("sys.argv", ["seo_catalog_gate.py", "--verify", str(manifest)]),
            patch.object(gate, "revision_only", return_value="2" * 32),
        ):
            self.assertEqual(gate.main(), 3)

    def test_revision_probe_fetches_only_metadata(self):
        with patch.object(seo, "fetch_storefront_rpc", return_value={"revision": "1" * 32}) as rpc:
            self.assertEqual(gate.revision_only(), "1" * 32)
        rpc.assert_called_once_with("get_storefront_publish_catalog", {"p_revision_only": True})
