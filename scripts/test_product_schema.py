import json
import re
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from unittest.mock import patch

import build_inventory_pages as inventory
import build_seo as seo
import build_seo_integrated as integrated


def schema_nodes(html):
    nodes = []
    for payload in re.findall(r'<script type="application/ld\+json">(.*?)</script>', html, re.DOTALL):
        nodes.extend(json.loads(payload)["@graph"])
    return nodes


class ProductSchemaTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.products_dir = self.root / "products"
        self.enterContext(patch.multiple(seo, ROOT=self.root, PRODUCTS_DIR=self.products_dir))

    def test_omits_schema_for_unusable_prices(self):
        for price in (None, "", 0, -5, True, "Contact for pricing", "4_00", "NaN", float("inf"), "0.004"):
            with self.subTest(price=price):
                product = {"price": price}
                self.assertIsNone(seo.product_schema(product))
                self.assertEqual(seo.display_price(product), "Contact for pricing")

    def test_base_and_integrated_graphs_omit_only_the_unsupported_product(self):
        quote = {
            "item_id": 1, "slug": "quote", "public_name": "Special request",
            "purchase_mode": "inquiry", "price": 0, "in_stock": True,
        }
        fixed = {
            "item_id": 2, "slug": "fixed", "public_name": "10-count feeder pack",
            "purchase_mode": "inquiry", "price": "10.00", "in_stock": True,
            "local_pickup_only": True, "store_category": "feeders",
        }
        for builder in (seo.write_product_pages, integrated.integrate_product_pages):
            with self.subTest(builder=builder.__name__):
                urls = builder([quote, fixed])
                quote_page = (self.products_dir / "quote.html").read_text(encoding="utf-8")
                quote_nodes = schema_nodes(quote_page)
                self.assertNotIn(None, quote_nodes)
                self.assertFalse(any(node["@type"] == "Product" for node in quote_nodes))
                self.assertIn(seo.business_schema(), quote_nodes)
                self.assertIn(urls[0], quote_page)
                self.assertIn("Contact for pricing", quote_page)

                fixed_page = (self.products_dir / "fixed.html").read_text(encoding="utf-8")
                fixed_nodes = schema_nodes(fixed_page)
                products = [node for node in fixed_nodes if node["@type"] == "Product"]
                self.assertEqual(len(products), 1)
                offer = products[0]["offers"]
                self.assertEqual(offer["price"], "10.00")
                self.assertEqual(offer["priceCurrency"], "USD")
                self.assertEqual(offer["availability"], "https://schema.org/InStock")
                self.assertEqual(offer["areaServed"]["name"], "Colorado")
                self.assertIn("$10.00", fixed_page)

    def test_inventory_build_keeps_priced_out_of_stock_offer_and_prunes_removed_page(self):
        gone = {"item_id": 3, "slug": "delisted", "price": 5}
        checkout = {
            "item_id": 4, "slug": "out-of-stock", "public_name": "Amazon Sword",
            "purchase_mode": "checkout", "price": 2, "in_stock": False,
        }
        seo.write_product_pages([gone])
        guide_url = f"{seo.BASE_URL}/care-guides/example.html"
        seo.write_sitemap([(guide_url, "2026-11-28"), (seo.product_url(gone), None)])
        llms = self.root / "llms.txt"
        llms.write_text("## Current product detail pages\n\nOld listing\n\n## Care\n\nGuide\n", encoding="utf-8")
        fixture = self.root / "catalog.json"
        fixture.write_text(json.dumps([checkout]), encoding="utf-8")
        photo_script = self.root / "product-page.js"
        with (
            patch.object(inventory.post, "PRODUCTS_DIR", self.products_dir),
            patch.multiple(inventory.gallery, PRODUCTS_DIR=self.products_dir, PRODUCT_PAGE_JS=photo_script),
        ):
            inventory.build(fixture)

        self.assertFalse((self.products_dir / "delisted.html").exists())
        sitemap = ET.parse(self.root / "sitemap.xml").getroot()
        ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        self.assertEqual(
            [entry.findtext("s:loc", namespaces=ns) for entry in sitemap],
            [guide_url, seo.product_url(checkout)],
        )
        self.assertEqual(sitemap[0].findtext("s:lastmod", namespaces=ns), "2026-11-28")
        self.assertIn("## Care\n\nGuide", llms.read_text(encoding="utf-8"))
        html = (self.products_dir / "out-of-stock.html").read_text(encoding="utf-8")
        product, = [node for node in schema_nodes(html) if node["@type"] == "Product"]
        self.assertEqual(product["offers"]["price"], "2.00")
        self.assertEqual(product["offers"]["availability"], "https://schema.org/OutOfStock")
        self.assertIn('data-product-price>$2.00', html)
        self.assertRegex(html, r'data-product-stock[^>]*>Out of stock</span>')


class CheckedInProductSchemaTest(unittest.TestCase):
    def test_checked_in_product_graphs_match_visible_fields(self):
        paths = sorted(seo.PRODUCTS_DIR.glob("*.html"))
        sitemap = ET.parse(seo.ROOT / "sitemap.xml").getroot()
        prefix = f"{seo.BASE_URL}/products/"
        urls = {
            node.text.removeprefix(prefix)
            for node in sitemap.findall("{*}url/{*}loc")
            if node.text and node.text.startswith(prefix)
        }
        self.assertEqual({path.name for path in paths}, urls)
        for path in paths:
            with self.subTest(page=path.name):
                html = path.read_text(encoding="utf-8")
                nodes = schema_nodes(html)
                self.assertNotIn(None, nodes)
                products = [node for node in nodes if node["@type"] == "Product"]
                price = re.search(r'<strong data-product-price>([^<]+)</strong>', html)[1]
                if price == "Contact for pricing":
                    self.assertEqual(products, [])
                    continue
                product, = products
                offer = product["offers"]
                stock = re.search(r'<span data-product-stock[^>]*>([^<]+)</span>', html)[1]
                self.assertEqual(offer["price"], price.removeprefix("$").replace(",", ""))
                self.assertEqual(offer["priceCurrency"], "USD")
                self.assertEqual(
                    offer["availability"],
                    "https://schema.org/InStock" if stock == "In stock" else "https://schema.org/OutOfStock",
                )


if __name__ == "__main__":
    unittest.main()
