# Legacy DigiSilat — oracle only

The AdonisJS 4.1 application, kept **only** as the behavioural reference for
the Bun rewrite. Nothing in this directory is part of the running app.

| Path | Role |
|---|---|
| `app/`, `config/`, `database/`, `start/`, `server.js`, `ace` | the legacy Adonis source |
| `fixtures/services/`, `fixtures/socket/`, `fixtures/db/` | golden captures used by the service/socket/DB parity suites |
| `fixtures/http/` | historical Edge HTML captures (no longer part of the gate) |
| `harness/` | Docker harness used to boot the oracle and regenerate service/socket/DB captures |
| `samples/exported/` | historic bracket XLSX outputs, kept as reference data |
| `public/`, `templates/`, `exported/` | **symlinks to the root runtime trees** |

The root `public/` and `templates/` trees are still used by the Bun app (CSS,
images, XLSX/DOCX print templates) and are symlinked here so the oracle sees the
same bytes. `resources/views/` was deleted at the React cutover: the oracle can
no longer render Edge pages, and the HTTP HTML parity suite was retired with it.
The server, services and socket contract remain the reference for the remaining
parity suites.

The production/test seed lives at `../seed/digisilat.seed.sqlite` (Docker first
boot and the test suite). `fixtures/db/` keeps the captured copy used for hashes
and provenance; `seed/` is the one the app reads.
