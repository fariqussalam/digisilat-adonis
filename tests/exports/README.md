# Export smoke tests (`src/exports/**`)

Real files are produced on every run (XLSX/DOCX in a temp dir, PDF in a temp dir
plus a tiny local HTTP page). No database and no app server are required.

```bash
bun test tests/exports
```

| Test file | Proves |
|---|---|
| `filenames.test.ts` | The legacy file-name contract: `Bagan-<turnamen>-<kelas>-<YYYYMMDDHHmmss>.xlsx` in Asia/Jakarta, `exported/…` relative path, `jadwal-tanding-<epochms>.docx`, `jadwal-tanding-gelanggang -<n>-<epochms>.docx` (legacy space), `pool-<n>.docx`, `jadwal-seni.docx`. |
| `xlsx.test.ts` | `buildBracketWorkbook` fills `D_<n>` by draw number, keeps `B_<n>` as the untouched formula drawing, and `writeBracketXlsx` writes a re-openable workbook under the legacy name/temp dir and returns `exported/<filename>` as the JSON path. |
| `docx.test.ts` | `renderDocx` renders all three frozen templates (unzip → `word/document.xml` contains the substituted names) and preserves the legacy single-pool empty-body quirk. |
| `pdf.test.ts` | `renderPdf` prints a page through puppeteer-core + the resolved Chromium: `%PDF-`, at least one page, US Letter landscape (`/MediaBox [0 0 792 612]`). Runs unconditionally — a broken PDF pipeline fails the suite. |

## Chromium binary and shared libraries

The Playwright-cached Chromium is at
`~/.cache/ms-playwright/chromium-1228/chrome-linux64/chrome` — note
`chrome-linux64`, not `chrome-linux` (the resolver accepts both layouts plus
`chromium`/`google-chrome` on `PATH`).

That browser needs the Chromium `.so` set (`libatk`, `libcairo`, `libgbm`,
`libpango`, …). `renderPdf` resolves a library directory automatically:

1. `CHROMIUM_LIBS` or `CHROMIUM_LIBS_PATH` — a directory (or `:`-separated list);
   both the directory itself and the Ubuntu layouts inside it are checked
   (`runtime/usr/lib/x86_64-linux-gnu`, `usr/lib/x86_64-linux-gnu`,
   `lib/x86_64-linux-gnu`);
2. `/tmp/*browser-libs*` — the extracted Chromium sysroot used in this sandbox
   (`/tmp/visfes-browser-libs.<suffix>/runtime/usr/lib/x86_64-linux-gnu`).

The first launch attempt uses the ambient environment; only when it fails with a
missing-shared-library error does `renderPdf` relaunch with `LD_LIBRARY_PATH`
pointing at the resolved directory. It also retries with
`--no-sandbox --disable-setuid-sandbox` when the host has no usable sandbox, and
both retries compose.

Exact combination verified working on this host:

```text
executable: /home/agent/.cache/ms-playwright/chromium-1228/chrome-linux64/chrome
libs dir:   /tmp/visfes-browser-libs.lsAynN/runtime/usr/lib/x86_64-linux-gnu
env:        LD_LIBRARY_PATH=/tmp/visfes-browser-libs.lsAynN/runtime/usr/lib/x86_64-linux-gnu
args:       --disable-dev-shm-usage --no-sandbox --disable-setuid-sandbox
```

Because the libs dir is auto-detected, `bun test tests/exports` now passes with no
extra environment: 20 pass / 0 fail, PDF **23,472 bytes, 1 page**,
`/MediaBox [0 0 792 612]`. The same renderer also printed the legacy oracle page
`http://127.0.0.1:13333/tanding/gelanggang/1/dewan?for_printed=1` to
**975,399 bytes, 1 page** (and `/tanding/gelanggang/1?for_printed=1` to
162,195 bytes, 1 page).

If Chromium still cannot start, `renderPdf` throws `ChromiumLibrariesNotFoundError`
containing the exact `ldd` output and the library directories that were tried.
`renderPdf` always closes the browser in `finally`; the `env` option can pass
additional child-process variables.

## Legacy oracle (optional, manual)

```bash
scripts/legacy-harness/run.sh --no-build   # :13333, legacy AdonisJS on Node 14
scripts/legacy-harness/run.sh --stop
```

The parity facts asserted/documented in the tests were captured from it
(`pool1.docx` 1,903,397 B empty body; DOCX text equality between easy-template-x
2.0.0 and 8.1.1 for all four legacy data shapes) and from the committed legacy
exports `exported/Bagan-Pra Porda 2021-*.xlsx` (2 sheets, `B_<n>` formulas with
stale cached results).
