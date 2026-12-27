import contextlib
import io
import json
import re
import secrets
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import transfer_archive as transfer


class TransferTest(unittest.TestCase):
    @staticmethod
    def local_credentials():
        compose = (Path(transfer.__file__).resolve().parents[1] / "docker-compose.yml").read_text()
        return [
            re.search(r"PROCESS_DOCUMENTS_MINIO_" + key + r":-([^}]+)", compose)[1]
            for key in ("ACCESS_KEY", "SECRET_KEY")
        ]

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.source = self.root / "source"
        self.stage = self.root / "restore"
        self.source.mkdir()
        self.stage.mkdir()
        self.runtime = self.source / "runtime.json"
        self.env = self.root / "production.env"
        self.storage = self.source / "storage.tar.gz"
        with tarfile.open(self.storage, "w:gz") as archive:
            marker = tarfile.TarInfo("storage/minio/.minio.sys")
            marker.type = tarfile.DIRTYPE
            archive.addfile(marker)
        (self.source / "database.dump").write_bytes(b"PGDMP-example")

    def capture(self, mode):
        def container(env, target, source):
            return {"Config": {"Env": env}, "Mounts": [
                {"Destination": target, "Type": "bind", "Source": str(self.source / source)},
            ]}

        data = [
            container(["DB_HOST=postgres", "DB_DATABASE=test", "APP_KEY=" + "a" * 32,
                       f"PROCESS_DOCUMENTS_SMB_ENABLED={mode}"], "/app/nocobase/storage", "storage"),
            container(["POSTGRES_DB=test", "POSTGRES_USER=test"], "", ""),
            container(["MINIO_ROOT_USER=test", "MINIO_ROOT_PASSWORD=test"], "/data", "storage/minio"),
        ]
        with patch("sys.stdin", io.StringIO(json.dumps(data))), contextlib.chdir(self.source):
            transfer.capture(self.runtime)

    def unpack(self, legacy=False):
        backup = self.root / "backup.tar"
        with tarfile.open(backup, "w") as archive:
            for name in sorted(transfer.BACKUP_FILES):
                archive.add(self.source / name, name)
            if not legacy:
                archive.add(self.source / "manifest.json", "manifest.json")
        transfer.unpack(backup, self.stage)

    def test_local_minio_defaults_never_reach_a_generated_environment(self):
        self.capture("false")
        access, secret = self.local_credentials()
        original = json.loads(self.runtime.read_text())
        for key, value in [
            ("MINIO_ROOT_USER", access), ("MINIO_ROOT_PASSWORD", secret),
            ("FILE_STORAGE_SECRET_KEY", secret), ("PROCESS_DOCUMENTS_MINIO_ACCESS_KEY", access),
            ("CHAT_MINIO_SECRET_KEY", secret),
        ]:
            with self.subTest(key=key):
                self.runtime.write_text(json.dumps({**original, key: value}))
                with self.assertRaisesRegex(ValueError, "MinIO") as error:
                    transfer.prepare_config(self.runtime, self.env, "https://test.invalid")
                self.assertNotIn(value, str(error.exception))
                self.assertFalse(self.env.exists())

    def test_prepared_environment_checks_minio_and_preserves_independent_keys(self):
        self.capture("false")
        access, secret = self.local_credentials()
        runtime = {**json.loads(self.runtime.read_text()), "MINIO_ROOT_USER": access,
                   "MINIO_ROOT_PASSWORD": secret, "FILE_STORAGE_ACCESS_KEY": access,
                   "FILE_STORAGE_SECRET_KEY": secret, "CHAT_MINIO_ACCESS_KEY": "independent"}
        self.runtime.write_text(json.dumps(runtime))
        app = {**runtime, "FILE_STORAGE_ACCESS_KEY": "new-user", "FILE_STORAGE_SECRET_KEY": "new-key"}
        root = {"MINIO_ROOT_USER": "new-user", "MINIO_ROOT_PASSWORD": "new-key"}

        def verify(target, storage):
            services = {"app": {"environment": target}, "minio": {"environment": storage}}
            with patch("sys.stdin", io.StringIO(json.dumps({"services": services}))):
                transfer.verify_config(self.runtime)

        verify(app, root)
        with self.assertRaisesRegex(ValueError, "MinIO"):
            verify(app, {**root, "MINIO_ROOT_PASSWORD": secret})
        with self.assertRaisesRegex(ValueError, "MinIO"):
            verify({**app, "CHAT_MINIO_SECRET_KEY": secret}, root)
        with self.assertRaisesRegex(ValueError, "CHAT_MINIO_ACCESS_KEY"):
            verify({**app, "CHAT_MINIO_ACCESS_KEY": "changed"}, root)
        with self.assertRaisesRegex(ValueError, "FILE_STORAGE_SECRET_KEY"):
            verify({**app, "FILE_STORAGE_SECRET_KEY": "different"}, root)

    def test_custom_minio_root_rotation_follows_the_pair_without_changing_service_keys(self):
        self.capture("false")
        user, old, new, service = (secrets.token_hex(16) for _ in range(4))
        runtime = {
            **json.loads(self.runtime.read_text()),
            "MINIO_ROOT_USER": user, "MINIO_ROOT_PASSWORD": old,
            "FILE_STORAGE_ACCESS_KEY": user, "FILE_STORAGE_SECRET_KEY": old,
            "PROCESS_DOCUMENTS_MINIO_ACCESS_KEY": user, "PROCESS_DOCUMENTS_MINIO_SECRET_KEY": old,
            "CHAT_MINIO_ACCESS_KEY": service, "CHAT_MINIO_SECRET_KEY": old,
        }
        self.runtime.write_text(json.dumps(runtime))

        def verify(app, root):
            services = {"app": {"environment": app}, "minio": {"environment": root}}
            with patch("sys.stdin", io.StringIO(json.dumps({"services": services}))):
                transfer.verify_config(self.runtime)

        verify(runtime, runtime)
        with self.assertRaisesRegex(ValueError, "FILE_STORAGE_SECRET_KEY"):
            verify(runtime, {"MINIO_ROOT_USER": user, "MINIO_ROOT_PASSWORD": new})
        for login in (user, secrets.token_hex(16)):
            root = {"MINIO_ROOT_USER": login, "MINIO_ROOT_PASSWORD": new}
            target = {**runtime, "FILE_STORAGE_ACCESS_KEY": login, "FILE_STORAGE_SECRET_KEY": new,
                      "PROCESS_DOCUMENTS_MINIO_ACCESS_KEY": login, "PROCESS_DOCUMENTS_MINIO_SECRET_KEY": new}
            with self.subTest(same_login=login == user):
                with self.assertRaisesRegex(ValueError, "FILE_STORAGE_SECRET_KEY") as failure:
                    verify({**target, "FILE_STORAGE_SECRET_KEY": old}, root)
                self.assertNotIn(old, str(failure.exception))
                self.assertNotIn(new, str(failure.exception))
                verify(target, root)
                with self.assertRaisesRegex(ValueError, "PROCESS_DOCUMENTS_MINIO_SECRET_KEY"):
                    verify({**target, "PROCESS_DOCUMENTS_MINIO_SECRET_KEY": old}, root)
                with self.assertRaisesRegex(ValueError, "CHAT_MINIO_SECRET_KEY"):
                    verify({**target, "CHAT_MINIO_SECRET_KEY": new}, root)

    def test_a_partial_source_root_pair_still_checks_both_target_values(self):
        self.capture("false")
        runtime = json.loads(self.runtime.read_text())
        root = {"MINIO_ROOT_USER": secrets.token_hex(16), "MINIO_ROOT_PASSWORD": secrets.token_hex(16)}
        app = {**runtime, "FILE_STORAGE_ACCESS_KEY": root["MINIO_ROOT_USER"],
               "FILE_STORAGE_SECRET_KEY": root["MINIO_ROOT_PASSWORD"]}
        for present, missing in (("FILE_STORAGE_ACCESS_KEY", "FILE_STORAGE_SECRET_KEY"),
                                 ("FILE_STORAGE_SECRET_KEY", "FILE_STORAGE_ACCESS_KEY")):
            with self.subTest(present=present):
                self.runtime.write_text(json.dumps({**runtime, present: runtime[transfer.STORAGE_CREDENTIALS[present]]}))
                target = {**app, missing: runtime[transfer.STORAGE_CREDENTIALS[missing]]}
                services = {"app": {"environment": target}, "minio": {"environment": root}}
                with patch("sys.stdin", io.StringIO(json.dumps({"services": services}))):
                    with self.assertRaisesRegex(ValueError, missing):
                        transfer.verify_config(self.runtime)
                services["app"]["environment"] = app
                with patch("sys.stdin", io.StringIO(json.dumps({"services": services}))):
                    transfer.verify_config(self.runtime)

    def test_smb_mode_is_preserved_and_checked(self):
        self.capture("true")
        transfer.write_manifest(self.source)
        self.unpack()
        runtime = self.stage / "runtime.json"
        transfer.prepare_config(runtime, self.env, "https://test.invalid")
        self.assertIn("PROCESS_DOCUMENTS_SMB_ENABLED='true'", self.env.read_text())
        self.assertEqual(transfer.smb_mode(runtime, self.env), "true")
        self.env.write_text("PROCESS_DOCUMENTS_SMB_ENABLED=false\n")
        with self.assertRaisesRegex(ValueError, "SMB"):
            transfer.smb_mode(runtime, self.env)
        app = json.loads(runtime.read_text())
        del app["PROCESS_DOCUMENTS_SMB_ENABLED"]
        with patch("sys.stdin", io.StringIO(json.dumps({"services": {"app": {"environment": app}}}))):
            with self.assertRaisesRegex(ValueError, "SMB"):
                transfer.verify_config(runtime)

    def test_legacy_import_keeps_original_default_and_allows_explicit_smb(self):
        self.capture("false")
        runtime = json.loads(self.runtime.read_text())
        runtime.pop("PROCESS_DOCUMENTS_SMB_ENABLED", None)
        self.runtime.write_text(json.dumps(runtime))
        with contextlib.redirect_stderr(io.StringIO()) as warnings:
            self.unpack(legacy=True)
        self.assertIn("контрольных сумм", warnings.getvalue())
        subprocess.run([
            sys.executable, "-B", transfer.__file__, "prepare", self.runtime, self.env, "https://test.invalid", ""
        ], check=True)
        self.assertEqual(transfer.smb_mode(self.runtime, self.env), "false")
        other = self.root / "other.env"
        transfer.prepare_config(self.runtime, other, "https://test.invalid", "true")
        self.assertEqual(transfer.smb_mode(self.runtime, other), "true")

    def test_smb_preflight_never_creates_an_identity(self):
        deploy = Path(transfer.__file__).parent
        script = (deploy / "transfer.sh").read_text()
        self.assertLess(script.index('prepare-smb.sh" --verify'), script.index('mv "${stage}/storage" storage'))
        setup = (deploy / "prepare-smb.sh").read_text()
        # Exercise only the marker comparison with files in a temporary directory, without mounting anything.
        check = setup.split("identity_file=/etc/log-company/smb.id\n", 1)[1].split("\nelse\n", 1)[0] + "\nelse exit 2; fi"
        command = "set -eu\nverify_only=true\nmarker=share\nidentity_file=id\nfail() { exit 1; }\n" + check

        def verify():
            return subprocess.run(["bash", "-c", command], cwd=self.stage, capture_output=True).returncode

        self.assertNotEqual(verify(), 0)
        self.assertEqual(list(self.stage.iterdir()), [])
        (self.stage / "share").write_text("a" * 32)
        self.assertNotEqual(verify(), 0)
        (self.stage / "id").write_text("b" * 32)
        self.assertNotEqual(verify(), 0)
        (self.stage / "id").write_text("a" * 32)
        self.assertEqual(verify(), 0)

    def test_duplicate_manifest_key_rejected(self):
        self.capture("false")
        transfer.write_manifest(self.source)
        path = self.source / "manifest.json"
        path.write_text('{"version":1,' + path.read_text()[1:])
        with self.assertRaisesRegex(ValueError, "Повтор"):
            self.unpack()

    def test_incomplete_manifest_rejected(self):
        self.capture("false")
        transfer.write_manifest(self.source)
        path = self.source / "manifest.json"
        manifest = json.loads(path.read_text())
        del manifest["files"]["storage.tar.gz"]
        path.write_text(json.dumps(manifest))
        with self.assertRaisesRegex(ValueError, "формат"):
            self.unpack()

    def test_changed_dump_with_valid_header_rejected_before_extraction(self):
        self.capture("false")
        transfer.write_manifest(self.source)
        (self.source / "database.dump").write_bytes(b"PGDMP-changed")
        with self.assertRaisesRegex(ValueError, "database.dump"):
            self.unpack()
        self.assertFalse((self.stage / "storage").exists())

    def test_export_rejects_storage_links_before_publishing_the_manifest(self):
        self.capture("false")
        with tarfile.open(self.storage, "w:gz") as archive:
            link = tarfile.TarInfo("storage/files/link")
            link.type = tarfile.SYMTYPE
            link.linkname = "another.pdf"
            archive.addfile(link)
        result = subprocess.run(
            [sys.executable, "-B", transfer.__file__, "manifest", self.source],
            capture_output=True, text=True, check=False,
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Недопустимый тип", result.stderr)
        self.assertFalse((self.source / "manifest.json").exists())

    def test_stripped_manifest_is_not_legacy(self):
        self.capture("false")
        with self.assertRaisesRegex(ValueError, "контрольных сумм"):
            self.unpack(legacy=True)

    def test_checks_gzip_trailer_even_with_matching_hash(self):
        self.capture("false")
        data = bytearray(self.storage.read_bytes())
        data[-8] ^= 1
        self.storage.write_bytes(data)
        transfer.write_manifest(self.source)
        with self.assertRaisesRegex(ValueError, "gzip"):
            self.unpack()

    def test_legacy_truncated_gzip_rejected(self):
        self.capture("false")
        runtime = json.loads(self.runtime.read_text())
        del runtime["PROCESS_DOCUMENTS_SMB_ENABLED"]
        self.runtime.write_text(json.dumps(runtime))
        self.storage.write_bytes(self.storage.read_bytes()[:-3])
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaisesRegex(ValueError, "gzip"):
            self.unpack(legacy=True)


if __name__ == "__main__":
    unittest.main()
