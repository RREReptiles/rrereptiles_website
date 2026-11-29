import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

import build_product_thumbnails as thumbnails


class CatalogPhotoImportTest(unittest.TestCase):
    origin = "catalog.example.com"

    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        root = Path(directory)
        self.output = root / "product-thumbnails"
        self.manifest = root / "product-thumbnails.json"
        self.enterContext(patch.multiple(thumbnails, OUTPUT=self.output, MANIFEST=self.manifest))
        self.opener = self.enterContext(patch.object(thumbnails.urllib.request, "build_opener")).return_value
        source = io.BytesIO()
        Image.new("RGB", (1000, 500), "green").save(source, format="PNG")
        self.opener.open.side_effect = lambda *_args, **_kwargs: io.BytesIO(source.getvalue())
        self.old_entry = {
            "card": "/images/product-thumbnails/10-480.webp",
            "detail": "/images/product-thumbnails/10-960.webp",
            "source": "/images/old.jpg",
        }
        self.manifest.write_text(json.dumps({"10": self.old_entry}), encoding="utf-8")

    def source(self, name):
        return f"https://{self.origin}/storage/v1/object/public/item-photos/items/10/{name}.png"

    def run_import(self, urls, *, cleared=False):
        catalog = [{"item_id": 10, "image_url": next(iter(urls), None), "image_urls": urls}]
        if cleared:
            catalog[0]["photo_gallery_cleared"] = True
        thumbnails.import_catalog_photos(catalog, thumbnails.read_manifest(), self.origin)
        return thumbnails.read_manifest().get("10")

    def test_reuses_images_when_order_changes_and_removes_stale_gallery(self):
        first, second = self.source("first"), self.source("second")
        entry = self.run_import([first, second, first])
        self.assertEqual(self.opener.open.call_count, 2)
        self.assertEqual(len(entry["gallery"]), 2)
        self.assertEqual(entry["card"], entry["gallery"][0]["card"])
        self.assertEqual(entry["website"], self.old_entry)
        for variant, expected_size in (("card", (480, 240)), ("detail", (960, 480))):
            with Image.open(self.output / Path(entry[variant]).name) as image:
                self.assertEqual((image.format, image.size), ("WEBP", expected_size))

        self.opener.open.reset_mock()
        reordered = self.run_import([second, first])
        self.opener.open.assert_not_called()
        self.assertEqual(reordered["gallery"], entry["gallery"][::-1])

        replacement = self.source("replacement")
        self.run_import([second, replacement])
        self.opener.open.assert_called_once_with(replacement, timeout=20)
        self.assertFalse((self.output / Path(entry["detail"]).name).exists())
        self.assertIsNone(self.run_import([]))
        self.assertEqual(list(self.output.iterdir()), [])

    def test_legacy_photo_requires_current_catalog_reference(self):
        self.assertEqual(self.run_import(["https://rrereptiles.com/images/old.jpg"]), self.old_entry)
        self.opener.open.assert_not_called()

    def test_failed_import_keeps_the_last_successful_manifest_and_assets(self):
        self.run_import([self.source("existing")])
        previous_manifest = self.manifest.read_bytes()
        previous_files = set(self.output.iterdir())
        successful_download = self.opener.open.side_effect
        self.opener.open.side_effect = [successful_download(), OSError("photo unavailable")]
        with self.assertRaisesRegex(RuntimeError, "item 10"):
            self.run_import([self.source("new"), self.source("unavailable")])
        self.assertEqual(self.manifest.read_bytes(), previous_manifest)
        self.assertEqual(set(self.output.iterdir()), previous_files)

    def test_saved_empty_gallery_uses_the_logo_instead_of_the_old_site_photo(self):
        self.run_import([self.source("existing")])
        self.opener.open.reset_mock()
        entry = self.run_import([], cleared=True)
        self.assertEqual(entry["card"], "/images/Logo.svg")
        self.assertEqual(entry["detail"], "/images/Logo.svg")
        self.assertEqual(entry["gallery"], [])
        self.assertEqual(entry["website"], self.old_entry)
        self.assertEqual(self.run_import([], cleared=True), entry)
        self.assertEqual(list(self.output.iterdir()), [])
        self.opener.open.assert_not_called()

    def test_only_downloads_photos_for_the_current_item_from_the_catalog_origin(self):
        self.assertEqual(self.run_import([
            self.source("wrong_host").replace(self.origin, "other.example.com"),
            self.source("wrong_item").replace("/items/10/", "/items/11/"),
            self.source("path_traversal").replace("/items/10/", "/items/10/%2e%2e/"),
            self.source("signed") + "?token=example",
        ]), None)
        self.opener.open.assert_not_called()


if __name__ == "__main__":
    unittest.main()
