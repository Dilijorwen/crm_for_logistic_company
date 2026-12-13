import hashlib
import json
import sqlite3
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "transfer-server-rights.sh"


@unittest.skipUnless(SCRIPT.is_file(), "Локальный скрипт переноса прав отсутствует")
class RightsTransferTest(unittest.TestCase):
    def setUp(self):
        script = SCRIPT.read_text(encoding="utf-8")
        query = script.split("owner_query=\"$(cat <<'SQL'\n", 1)[1].split("\nSQL", 1)[0]
        check = script.split("WITH referenced AS (", 1)[1].split("\n  ) THEN", 1)[0]
        self.assertLess(script.index("WITH referenced AS ("), script.index("UPDATE public.roles"))
        db = self.db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.create_function("jsonb_build_array", -1, lambda *args: json.dumps(args))
        db.create_function("convert_to", 2, lambda value, encoding: value.encode(encoding))
        db.create_function("sha256", 1, lambda value: hashlib.sha256(value).digest())
        db.create_function("encode", 2, lambda value, _: value.hex())
        db.create_function("split_part", 3, lambda value, sep, n: value.split(sep)[n - 1])
        db.executescript("""
            CREATE TABLE users(id, username, email, phone, "createdAt");
            CREATE TABLE our_companies(id, name, "createdAt");
            CREATE TABLE process_document_section_rules(id, rules);
            INSERT INTO users VALUES (1,'test','test@example.invalid',NULL,'2026-01-01');
            INSERT INTO our_companies VALUES (2,'Тест','2026-01-02');
            INSERT INTO process_document_section_rules VALUES ('ved:2','[{"kind":"user","subject":"1"}]');
            INSERT INTO process_document_section_rules VALUES ('permits:all','[{"kind":"role","subject":"role"}]');
        """)
        query = query.replace("public.", "")
        db.execute("CREATE TABLE source_owners AS " + query)
        db.execute("CREATE VIEW target_owners AS " + query)
        # SQLite's equivalent of the PostgreSQL JSON array iterator exposes the item in value.
        self.check = ("WITH referenced AS (" + check).replace("pg_temp.", "").replace(
            "jsonb_array_elements(r.rules) AS item", "json_each(r.rules) AS e"
        ).replace("item ->>", "e.value ->>")

    def test_owner_identity_is_required_even_for_identical_ids(self):
        self.assertIsNone(self.db.execute(self.check).fetchone())
        for change in (
            "UPDATE users SET username = 'other'",
            "DELETE FROM users",
            "UPDATE our_companies SET name = 'Другая'",
            "UPDATE our_companies SET \"createdAt\" = '2026-01-03'",
            "INSERT INTO our_companies VALUES(3,'Тест','2026-01-03')",
            "DELETE FROM source_owners WHERE kind = 'company'",
            "UPDATE source_owners SET identity_key = NULL WHERE kind = 'user'",
        ):
            with self.subTest(change=change):
                self.db.execute(change)
                self.assertIsNotNone(self.db.execute(self.check).fetchone())
                self.db.rollback()
