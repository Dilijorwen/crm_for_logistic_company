"""Подготовка архива и конфигурации для transfer.sh."""

import json
import re
import secrets
import shutil
import sys
import tarfile
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit


BACKUP_FILES = {"database.dump", "runtime.json", "storage.tar.gz"}
BUCKETS = {
    "FILE_STORAGE_BUCKET": "log-company-files",
    "PROCESS_DOCUMENTS_MINIO_BUCKET": "log-company-process-documents",
    "CHAT_MINIO_BUCKET": "log-company-chats",
}
INTEGRATIONS = ("FSA_USERNAME", "FSA_PASSWORD", "FSA_BASE_URL", "EAEU_BASE_URL", "SWIS_BASE_URL")
STORAGE_SETTINGS = tuple(
    f"{prefix}_{suffix}"
    for prefix in ("FILE_STORAGE", "PROCESS_DOCUMENTS_MINIO", "CHAT_MINIO")
    for suffix in ("REGION", "ACCESS_KEY", "SECRET_KEY")
)
REQUIRED_SETTINGS = {"APP_KEY", "DB_DATABASE", "DB_USER", "MINIO_ROOT_USER", "MINIO_ROOT_PASSWORD", "TZ", *BUCKETS}


def capture(output):
    app_container, postgres_container, minio_container = json.load(sys.stdin)
    app, postgres, minio = (
        dict(item.split("=", 1) for item in container["Config"]["Env"])
        for container in (app_container, postgres_container, minio_container)
    )
    if app.get("DB_HOST") != "postgres" or app.get("DB_DATABASE") != postgres["POSTGRES_DB"]:
        raise ValueError("Экспорт рассчитан на PostgreSQL из этого Compose.")
    for key in ("FILE_STORAGE_ENDPOINT", "PROCESS_DOCUMENTS_MINIO_ENDPOINT", "CHAT_MINIO_ENDPOINT"):
        if app.get(key, "http://minio:9000") != "http://minio:9000":
            raise ValueError(f"{key} должен указывать на MinIO из этого Compose.")
    for container, target, local_path in (
        (app_container, "/app/nocobase/storage", "storage"),
        (minio_container, "/data", "storage/minio"),
    ):
        mount = next((item for item in container["Mounts"] if item["Destination"] == target), {})
        expected = Path.cwd() / local_path
        if mount.get("Type") != "bind" or Path(mount["Source"]).resolve() != expected.resolve():
            raise ValueError(f"Данные {target} должны храниться в {expected}.")
    runtime = {
        "APP_KEY": app["APP_KEY"],
        "DB_DATABASE": postgres["POSTGRES_DB"],
        "DB_USER": postgres["POSTGRES_USER"],
        "MINIO_ROOT_USER": minio["MINIO_ROOT_USER"],
        "MINIO_ROOT_PASSWORD": minio["MINIO_ROOT_PASSWORD"],
        "TZ": app.get("TZ", "Etc/UTC"),
        **{key: app.get(key) or default for key, default in BUCKETS.items()},
        **{key: app.get(key, "") for key in INTEGRATIONS},
    }
    runtime.update({key: app[key] for key in STORAGE_SETTINGS if app.get(key)})
    with output.open("x", encoding="utf-8") as file:
        json.dump(runtime, file, ensure_ascii=False)


def storage_member(member, destination):
    path = PurePosixPath(member.name)
    if path.parts[:1] != ("storage",) or ".." in path.parts:
        raise ValueError(f"Недопустимый путь в архиве: {member.name!r}")
    if not (member.isdir() or member.isfile()):
        raise ValueError(f"Недопустимый тип файла в архиве: {member.name!r}")
    if path.parts[:2] == ("storage", "db"):
        raise ValueError("Для PostgreSQL в архиве используется только логический дамп.")
    safe_member = tarfile.data_filter(member, destination)
    if member.isdir():
        return safe_member.replace(mode=member.mode & 0o755)
    return safe_member


def unpack(backup, stage):
    with tarfile.open(backup, "r:") as archive:
        members = archive.getmembers()
        if sorted(member.name for member in members) != sorted(BACKUP_FILES):
            raise ValueError("Архив не соответствует формату transfer.sh.")
        for member in members:
            if not member.isfile() or (member.name == "runtime.json" and member.size > 64 * 1024):
                raise ValueError(f"Недопустимый файл в архиве: {member.name!r}")
            with archive.extractfile(member) as source, (stage / member.name).open("xb") as target:
                shutil.copyfileobj(source, target)
    with (stage / "database.dump").open("rb") as file:
        if file.read(5) != b"PGDMP":
            raise ValueError("Дамп должен быть создан pg_dump в формате custom.")
    with tarfile.open(stage / "storage.tar.gz", "r|gz") as archive:
        archive.extractall(stage, filter=storage_member)
    if not (stage / "storage" / "minio" / ".minio.sys").is_dir():
        raise ValueError("В архиве отсутствуют данные MinIO.")
    (stage / "storage.tar.gz").unlink()


def strong_key(value):
    return len(value) >= 32 and not re.search(r"replace-with|change-me|example\.com", value, re.I)


def read_runtime(runtime_file):
    runtime = json.loads(runtime_file.read_text(encoding="utf-8"))
    allowed = REQUIRED_SETTINGS.union(INTEGRATIONS, STORAGE_SETTINGS)
    if not isinstance(runtime, dict) or not REQUIRED_SETTINGS <= runtime.keys() <= allowed:
        raise ValueError("Архив содержит недопустимый набор настроек.")
    if any(not isinstance(value, str) or re.search(r"[\x00\r\n]", value) for value in runtime.values()):
        raise ValueError("Архив содержит недопустимое значение настройки.")
    return runtime


def prepare_config(runtime_file, output, url):
    origin = urlsplit(url)
    if (
        origin.scheme not in ("http", "https")
        or not origin.hostname
        or origin.username is not None
        or origin.path not in ("", "/")
        or origin.query
        or origin.fragment
        or re.search(r"[\s'{}]", url)
    ):
        raise ValueError("APP_PUBLIC_URL должен быть полным адресом, например https://crm.ваш-домен.ru.")
    runtime = read_runtime(runtime_file)
    if not strong_key(runtime["APP_KEY"]):
        runtime["APP_KEY"] = secrets.token_hex(32)
        print("Для исходного тестового APP_KEY создан рабочий ключ. Пользователям потребуется войти заново.")
    values = {
        **runtime,
        "APP_PUBLIC_URL": url.rstrip("/"),
        "DB_PASSWORD": secrets.token_hex(24),
        "INIT_LANG": "ru-RU",
        "INIT_ROOT_EMAIL": "admin@log-company.test",
        "INIT_ROOT_USERNAME": "admin",
        "INIT_ROOT_PASSWORD": f"Aa1!{secrets.token_hex(24)}",
    }
    with output.open("x", encoding="utf-8") as file:
        for key, value in values.items():
            quoted = value.replace("'", "\\'")
            file.write(f"{key}='{quoted}'\n")


def verify_config(runtime_file):
    runtime = read_runtime(runtime_file)
    services = json.load(sys.stdin)["services"]
    app = services["app"]["environment"]
    keys = [*BUCKETS, *(key for key in STORAGE_SETTINGS if key in runtime)]
    if strong_key(runtime["APP_KEY"]):
        keys.append("APP_KEY")
    for key in keys:
        if app.get(key) != runtime[key]:
            raise ValueError(f"{key} на VM должен совпадать с исходным значением.")


if __name__ == "__main__":
    try:
        command, *args = sys.argv[1:]
        if command == "capture":
            capture(Path(args[0]))
        elif command == "unpack":
            unpack(Path(args[0]), Path(args[1]))
        elif command == "prepare":
            prepare_config(Path(args[0]), Path(args[1]), args[2])
        elif command == "verify":
            verify_config(Path(args[0]))
        else:
            raise ValueError("Неизвестная команда.")
    except (OSError, EOFError, KeyError, TypeError, ValueError, tarfile.TarError) as error:
        sys.exit(f"Перенос: {error}")
