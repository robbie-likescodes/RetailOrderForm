"""Bundle the three existing role apps into one private Apps Script HTML file."""
import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ROLES = ("barista", "driver", "manager")


def source(name):
    return (ROOT / name).read_text(encoding="utf-8")


def build():
    # Keep app JavaScript, styles and the original local HTTP transport separate.
    # Escape HTML delimiters in the embedded source, including script end tags.
    assets = {role: [source(f"{role}/styles.css"), source(f"{role}/app.js")]
              for role in ROLES}
    bundle = json.dumps(assets, ensure_ascii=True, separators=(",", ":"))
    return (source("tools/PilotClient.html")
            .replace("/* BRAND_STYLE */", source("shared/branding.css"))
            .replace("/* ROLE_ASSETS */ null", bundle.replace("<", r"\u003c")))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    path = parser.parse_args().output
    path.write_text(build(), encoding="utf-8")
    print(f"Wrote {path} ({path.stat().st_size:,} bytes)")
