"""Generate bundled simulator data from IANA and Unicode CLDR release 48.2.

Usage: python3 scripts/generate-simulation-data.py SOURCE_DIRECTORY
The source filenames are listed in src/lib/links/simulation-data/README.md.
"""

import json
from pathlib import Path
import re
import sys
from xml.etree import ElementTree

SOURCE = Path(sys.argv[1])
OUTPUT = Path(__file__).resolve().parents[1] / "src/lib/links/simulation-data"


def write_catalog(filename, rows):
    with (OUTPUT / filename).open("w", encoding="utf-8") as output:
        json.dump(dict(sorted(rows)), output, ensure_ascii=False, indent=2)
        output.write("\n")


def languages(registry):
    for record in registry.split("%%"):
        if not re.search(r"(?m)^Type: language$", record):
            continue
        code = re.search(r"(?m)^Subtag: ([a-z]{2,8})$", record)
        if not code or code[1] in {"und", "unknown"}:
            continue
        names = re.findall(r"(?m)^Description: (.+)$", record)
        yield code[1], " / ".join(names)


def subdivisions(file, countries):
    for element in ElementTree.parse(file).findall(".//subdivision"):
        code = element.attrib["type"].upper()
        if code[:2] in countries and re.fullmatch(r"[A-Z]{2}[A-Z0-9]{1,3}", code):
            yield f"{code[:2]}-{code[2:]}", element.text


country_list = (OUTPUT.parent / "country-codes.ts").read_text().split("`")[1]
countries = set(country_list.split())
registry = (SOURCE / "language-subtag-registry").read_text(encoding="utf-8")
write_catalog("languages.json", languages(registry))
for language in ("en", "ja"):
    write_catalog(
        f"subdivisions-{language}.json",
        subdivisions(SOURCE / f"subdivisions-{language}.xml", countries),
    )
