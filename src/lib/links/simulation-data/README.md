# Rule simulator data

- [IANA Language Subtag Registry](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry),
  file date 2026-11-30. The catalog contains individual primary language
  subtags and their descriptions. Reserved code ranges remain available via
  manual entry where supported by the runtime.
- [Unicode CLDR 48.2 subdivisions](https://github.com/unicode-org/cldr/tree/release-48-2/common/subdivisions).
  The English and Japanese names are derived from `en.xml` and `ja.xml` under
  the [Unicode License v3](../../../../static/licenses/unicode-cldr.txt).

To regenerate the catalogs, download the IANA registry as
`language-subtag-registry` and the two CLDR files as `subdivisions-en.xml`
and `subdivisions-ja.xml` into one directory. Run
`python3 scripts/generate-simulation-data.py <directory>` from the repository
root, then format the resulting JSON with Prettier.
