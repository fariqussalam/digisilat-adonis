# Legacy DigiSilat — oracle only

The AdonisJS 4.1 application, kept **only** as the behavioural oracle for the
Bun rewrite. Nothing in this directory is part of the running app; the parity
suite boots it in Docker on demand (`legacy/harness/`) and compares captures.

| Path | Role |
|---|---|
| `app/`, `config/`, `database/`, `start/`, `server.js`, `ace` | the legacy Adonis source |
| `fixtures/` | committed golden captures (HTTP, services, socket, DB) read by `scripts/verify.sh` |
| `harness/` | Docker harness that boots the oracle and regenerates `fixtures/` |
| `samples/exported/` | historic bracket XLSX outputs, kept as reference data |
| `public/`, `resources/`, `templates/`, `exported/` | **symlinks to the root trees** |

The root `public/`, `resources/views/` and `templates/` trees are *not* legacy
dead weight: the Bun app serves and renders them today. They are symlinked into
this directory so the oracle sees exactly the same bytes. At Phase 7 the legacy
app and `fixtures/` can be deleted; the runtime trees stay.

The production/test seed lives at `../seed/digisilat.seed.sqlite` (Docker first
boot and the test suite). `fixtures/db/` keeps the captured copy used for hashes
and provenance; `seed/` is the one the app reads.
