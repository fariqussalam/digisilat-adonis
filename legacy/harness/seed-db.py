#!/usr/bin/env python3
"""seed-db.py - snapshot the legacy SQLite database as a test fixture.

Usage: seed-db.py <source.sqlite> <output-dir> [committed.sqlite]

Writes:
  <output-dir>/digisilat.seed.sqlite   byte-for-byte copy of the (migrated) source DB
  <output-dir>/digisilat.committed.sqlite  verbatim copy of the committed DB
  <output-dir>/schema.sql              CREATE TABLE/INDEX statements
  <output-dir>/seed.json               every user table as JSON rows
  <output-dir>/meta.json               hashes, row counts, migration state

The committed database/digisilat.sqlite is already migrated and seeded (see
adonis_schema), so tests can copy digisilat.seed.sqlite and run the rewrite
against exactly the same data the fixtures were captured from.
"""
import hashlib
import json
import os
import shutil
import sqlite3
import sys


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def sha256_text(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


def main():
    if len(sys.argv) not in (3, 4):
        sys.stderr.write('usage: seed-db.py <source.sqlite> <output-dir> [committed.sqlite]\n')
        return 2

    source, out_dir = sys.argv[1], sys.argv[2]
    committed = sys.argv[3] if len(sys.argv) == 4 else None
    if not os.path.isfile(source):
        sys.stderr.write('source DB not found: %s\n' % source)
        return 1

    os.makedirs(out_dir, exist_ok=True)
    seed_copy = os.path.join(out_dir, 'digisilat.seed.sqlite')
    shutil.copyfile(source, seed_copy)

    # `node ace migration:run` inserts adonis_schema.migration_time with
    # SQLite's CURRENT_TIMESTAMP, which would make the seed DB (and its hash)
    # change on every capture. Pin it to the timestamp of the previous
    # migration (1624632403415_add_jenis_seni_schema) so fixtures are stable.
    normaliser = sqlite3.connect(seed_copy)
    normaliser.execute(
        "UPDATE adonis_schema SET migration_time = '2021-06-25 14:48:42' "
        "WHERE migration_time > '2022-01-01'"
    )
    normaliser.commit()
    normaliser.execute('VACUUM')
    normaliser.close()
    committed_meta = None
    if committed and os.path.isfile(committed):
        committed_copy = os.path.join(out_dir, 'digisilat.committed.sqlite')
        shutil.copyfile(committed, committed_copy)
        committed_meta = {
            'file': 'digisilat.committed.sqlite',
            'sha256': sha256_file(committed),
            'bytes': os.path.getsize(committed),
            'note': 'verbatim database/digisilat.sqlite from the repo (one migration behind at capture time)',
        }

    con = sqlite3.connect(seed_copy)
    con.row_factory = sqlite3.Row
    cur = con.cursor()

    integrity = cur.execute('PRAGMA integrity_check').fetchone()[0]

    # Table objects first, then indexes/triggers/views.
    objects = cur.execute(
        "SELECT type, name, sql FROM sqlite_master "
        "WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' "
        "ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 "
        "WHEN 'view' THEN 2 ELSE 3 END, name"
    ).fetchall()
    schema_sql = '\n\n'.join(row['sql'].strip() + ';' for row in objects) + '\n'

    tables = [
        row[0]
        for row in cur.execute(
            "SELECT name FROM sqlite_master WHERE type='table' "
            "AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
    ]

    seed = {}
    counts = {}
    for table in tables:
        rows = cur.execute('SELECT * FROM "%s"' % table).fetchall()
        seed[table] = [dict(row) for row in rows]
        counts[table] = len(rows)

    migrations = []
    try:
        migrations = [
            {'name': row[0], 'batch': row[1], 'migration_time': row[2]}
            for row in cur.execute(
                'SELECT name, batch, migration_time FROM adonis_schema ORDER BY id'
            )
        ]
    except sqlite3.Error:
        pass

    con.close()

    seed_json = json.dumps(seed, indent=2, ensure_ascii=False, sort_keys=True) + '\n'
    with open(os.path.join(out_dir, 'seed.json'), 'w', encoding='utf-8') as handle:
        handle.write(seed_json)
    with open(os.path.join(out_dir, 'schema.sql'), 'w', encoding='utf-8') as handle:
        handle.write(schema_sql)

    meta = {
        'source': os.path.basename(source),
        'seed_sha256': sha256_file(seed_copy),
        'seed_bytes': os.path.getsize(seed_copy),
        'schema_sha256': sha256_text(schema_sql),
        'seed_json_sha256': sha256_text(seed_json),
        'integrity_check': integrity,
        'table_counts': counts,
        'migrations_applied': len(migrations),
        'migrations': migrations,
        'committed_db': committed_meta,
        'notes': [
            'database/digisilat.sqlite is committed seeded but MISSING the last migration (undian.is_locked); the seed fixture is captured after running node ace migration:run',
            'adonis_schema.migration_time for the late migration is pinned to 2021-06-25 14:48:42 to keep the seed bytes deterministic',
            'config/database.js resolves database/<DB_DATABASE>.sqlite; DB_DATABASE defaults to "digisilat"',
        ],
    }
    with open(os.path.join(out_dir, 'meta.json'), 'w', encoding='utf-8') as handle:
        handle.write(json.dumps(meta, indent=2, ensure_ascii=False) + '\n')

    print('[seed-db] wrote %s (%d bytes, sha256 %s)' % (seed_copy, meta['seed_bytes'], meta['seed_sha256'][:16]))
    print('[seed-db] tables: %s' % ', '.join('%s=%d' % (name, counts[name]) for name in tables))
    return 0


if __name__ == '__main__':
    sys.exit(main())
