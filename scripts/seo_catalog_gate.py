"""Allow existing SEO pages to remain published during a quota restriction.

An unavailable catalog must never be interpreted as an empty catalog: that
would replace real product pages with an empty generated site.
"""

import argparse
import json
import urllib.error
from pathlib import Path

import build_seo


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    try:
        catalog = build_seo.fetch_catalog()
    except RuntimeError as error:
        cause = error.__cause__
        if isinstance(cause, urllib.error.HTTPError) and cause.code == 402:
            print("Supabase returned HTTP 402; retaining verified existing SEO pages.")
            return 42
        raise
    if not catalog:
        raise RuntimeError("The public catalog is empty. Existing pages were retained.")
    if args.output:
        args.output.write_text(json.dumps(catalog), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
