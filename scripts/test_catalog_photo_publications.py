import unittest

from catalog_photo_publications import catalog_with_saved_photos


class SavedPhotoCatalogTest(unittest.TestCase):
    def test_uses_only_saved_gallery_and_preserves_the_rest_of_the_catalog(self):
        catalog = [
            {"item_id": 1, "public_name": "Hide", "image_urls": ["working.jpg"]},
            {"item_id": 2, "image_url": "removed.jpg", "image_urls": ["removed.jpg"]},
            {"item_id": 3, "image_url": "unsaved.jpg", "image_urls": ["unsaved.jpg"]},
        ]
        results = catalog_with_saved_photos(
            catalog, {"1": ["primary.jpg", "alternate.jpg"], "2": [], "9": ["private.jpg"]}
        )
        self.assertEqual(results[0], {
            "item_id": 1, "public_name": "Hide", "image_url": "primary.jpg",
            "image_urls": ["primary.jpg", "alternate.jpg"],
        })
        self.assertEqual(results[1:3], [
            {"item_id": 2, "image_url": None, "image_urls": [], "photo_gallery_cleared": True},
            {"item_id": 3, "image_url": None, "image_urls": []},
        ])

    def test_rejects_an_incomplete_or_invalid_snapshot(self):
        for photos in (None, [], {"1": "photo.jpg"}, {"1": [None]}):
            with self.subTest(photos=photos), self.assertRaises(RuntimeError):
                catalog_with_saved_photos([], photos)


if __name__ == "__main__":
    unittest.main()
