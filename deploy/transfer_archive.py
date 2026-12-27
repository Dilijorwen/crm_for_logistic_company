"""Подготовка архива и конфигурации для transfer.sh."""

import gzip
import hashlib
import json
import re
import secrets
import shutil
import sys
import tarfile
import zlib
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit


BACKUP_FILES = {"database.dump", "runtime.json", "storage.tar.gz"}
MANIFEST = "manifest.json"
SMB = "PROCESS_DOCUMENTS_SMB_ENABLED"
BUCKETS = {
    "FILE_STORAGE_BUCKET": "log-company-files",
    "PROCESS_DOCUMENTS_MINIO_BUCKET": "log-company-process-documents",
    "CHAT_MINIO_BUCKET": "log-company-chats",
}
INTEGRATIONS = ("FSA_USERNAME", "FSA_PASSWORD", "FSA_BASE_URL", "EAEU_BASE_URL", "SWIS_BASE_URL")
STORAGE_PREFIXES = ("FILE_STORAGE", "PROCESS_DOCUMENTS_MINIO", "CHAT_MINIO")
STORAGE_SETTINGS = tuple(
    f"{prefix}_{suffix}"
    for prefix in STORAGE_PREFIXES
    for suffix in ("REGION", "ACCESS_KEY", "SECRET_KEY")
)
REQUIRED_SETTINGS = {"APP_KEY", "DB_DATABASE", "DB_USER", "MINIO_ROOT_USER", "MINIO_ROOT_PASSWORD", "TZ", *BUCKETS}
# Fingerprints of the public development defaults in docker-compose.yml.
LOCAL_MINIO_DEFAULTS = {
    "ae0676a8b7cf41e794fb93b61c7173b7d8e043a79c59e91a5eba8026fc0f894a",
    "aea2e81c75a0c609ecb9f572d05b3d58ff22ff9e21a982769586a2b51f983008",
}
STORAGE_CREDENTIALS = {
    key: "MINIO_ROOT_USER" if key.endswith("_ACCESS_KEY") else "MINIO_ROOT_PASSWORD"
    for key in STORAGE_SETTINGS if key.endswith(("_ACCESS_KEY", "_SECRET_KEY"))
}


def local_minio_default(value):
    return bool(value) and hashlib.sha256(value.encode()).hexdigest() in LOCAL_MINIO_DEFAULTS


def check_minio_credentials(storage, app):
    for key in ("MINIO_ROOT_USER", "MINIO_ROOT_PASSWORD"):
        if not storage.get(key) or local_minio_default(storage[key]):
            raise ValueError(f"Задайте собственные ключи MinIO в .env.production перед переносом или запуском ({key}).")
    for key in STORAGE_CREDENTIALS:
        if local_minio_default(app.get(key)):
            raise ValueError(f"Замените тестовое значение {key} в .env.production на рабочий ключ MinIO.")


def parse_smb(value):
    if value not in ("true", "false"):
        raise ValueError(f"Для {SMB} укажите true или false.")
    return value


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
        SMB: parse_smb(app.get(SMB, "false")),
        **{key: app.get(key) or default for key, default in BUCKETS.items()},
        **{key: app.get(key, "") for key in INTEGRATIONS},
    }
    runtime.update({key: app[key] for key in STORAGE_SETTINGS if app.get(key)})
    with output.open("x", encoding="utf-8") as file:
        json.dump(runtime, file, ensure_ascii=False)


def validate_storage_member(member):
    path = PurePosixPath(member.name)
    if path.parts[:1] != ("storage",) or ".." in path.parts:
        raise ValueError(f"Недопустимый путь в архиве: {member.name!r}")
    if not (member.isdir() or member.isfile()):
        raise ValueError(f"Недопустимый тип файла в архиве: {member.name!r}")
    if path.parts[:2] == ("storage", "db"):
        raise ValueError("Для PostgreSQL в архиве используется только логический дамп.")


def storage_member(member, destination):
    validate_storage_member(member)
    safe_member = tarfile.data_filter(member, destination)
    if member.isdir():
        return safe_member.replace(mode=member.mode & 0o755)
    return safe_member


def unique_keys(items):
    result = {}
    for key, value in items:
        if key in result:
            raise ValueError("Повтор ключа в JSON архива.")
        result[key] = value
    return result


def describe_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return {"size": path.stat().st_size, "sha256": digest.hexdigest()}


def write_manifest(stage):
    files = {name: describe_file(stage / name) for name in sorted(BACKUP_FILES)}
    with (stage / MANIFEST).open("x", encoding="utf-8") as file:
        json.dump({"version": 1, "files": files}, file)


def verify_manifest(stage):
    manifest = json.loads((stage / MANIFEST).read_text(encoding="utf-8"), object_pairs_hook=unique_keys)
    if (not isinstance(manifest, dict) or set(manifest) != {"version", "files"} or
            type(manifest["version"]) is not int or manifest["version"] != 1 or
            not isinstance(manifest["files"], dict) or manifest["files"].keys() != BACKUP_FILES):
        raise ValueError("Некорректный формат файла контрольных сумм.")
    for name in sorted(BACKUP_FILES):
        expected = manifest["files"][name]
        if (not isinstance(expected, dict) or type(expected.get("size")) is not int or
                expected != describe_file(stage / name)):
            raise ValueError(f"Размер или контрольная сумма {name} не совпадает с архивом.")


def unpack(backup, stage):
    with tarfile.open(backup, "r:") as archive:
        members = archive.getmembers()
        names = sorted(member.name for member in members)
        if names not in (sorted(BACKUP_FILES), sorted(BACKUP_FILES | {MANIFEST})):
            raise ValueError("Архив не соответствует формату transfer.sh.")
        for member in members:
            if not member.isfile() or (member.name in ("runtime.json", MANIFEST) and member.size > 64 * 1024):
                raise ValueError(f"Недопустимый файл в архиве: {member.name!r}")
            with archive.extractfile(member) as source, (stage / member.name).open("xb") as target:
                shutil.copyfileobj(source, target)
    if MANIFEST in names:
        verify_manifest(stage)
    else:
        runtime = json.loads((stage / "runtime.json").read_text(encoding="utf-8"), object_pairs_hook=unique_keys)
        if SMB in runtime:
            raise ValueError("В архиве отсутствует файл контрольных сумм.")
        print("Старый архив без контрольных сумм. Проверьте происхождение копии. "
              "Если использовался SMB, задайте PROCESS_DOCUMENTS_SMB_ENABLED=true при импорте.", file=sys.stderr)
    with (stage / "database.dump").open("rb") as file:
        if file.read(5) != b"PGDMP":
            raise ValueError("Дамп должен быть создан pg_dump в формате custom.")
    try:
        with gzip.open(stage / "storage.tar.gz", "rb") as stream:
            with tarfile.open(fileobj=stream, mode="r|") as archive:
                archive.extractall(stage, filter=storage_member)
            # The tar end marker can precede the gzip trailer containing CRC and size.
            while stream.read(1024 * 1024):
                pass
    except (gzip.BadGzipFile, EOFError, zlib.error) as error:
        raise ValueError("Архив storage.tar.gz повреждён или обрезан. Проверка gzip не пройдена.") from error
    if not (stage / "storage" / "minio" / ".minio.sys").is_dir():
        raise ValueError("В архиве отсутствуют данные MinIO.")
    (stage / "storage.tar.gz").unlink()


def strong_key(value):
    return len(value) >= 32 and not re.search(r"replace-with|change-me|example\.com", value, re.I)


def read_runtime(runtime_file):
    runtime = json.loads(runtime_file.read_text(encoding="utf-8"), object_pairs_hook=unique_keys)
    allowed = REQUIRED_SETTINGS.union(INTEGRATIONS, STORAGE_SETTINGS, {SMB})
    if not isinstance(runtime, dict) or not REQUIRED_SETTINGS <= runtime.keys() <= allowed:
        raise ValueError("Архив содержит недопустимый набор настроек.")
    if any(not isinstance(value, str) or re.search(r"[\x00\r\n]", value) for value in runtime.values()):
        raise ValueError("Архив содержит недопустимое значение настройки.")
    if SMB in runtime:
        parse_smb(runtime[SMB])
    return runtime


def prepare_config(runtime_file, output, url, legacy_smb=""):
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
    check_minio_credentials(runtime, runtime)
    if SMB not in runtime:
        runtime[SMB] = parse_smb(legacy_smb or "false")
    elif legacy_smb and parse_smb(legacy_smb) != runtime[SMB]:
        raise ValueError("Указанный режим SMB не совпадает с исходным.")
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


def smb_mode(runtime_file, env_file):
    runtime = read_runtime(runtime_file)
    values = re.findall(rf"^[ \t]*{SMB}=(.*)$", env_file.read_text(encoding="utf-8"), re.MULTILINE)
    if len(values) > 1:
        raise ValueError(f"Укажите {SMB} только один раз.")
    value = values[0] if values else ""
    if len(value) >= 2 and value[0] in ("'", '"') and value[-1] == value[0]:
        value = value[1:-1]
    enabled = parse_smb(value or "false")
    if SMB in runtime and enabled != runtime[SMB]:
        raise ValueError("Режим SMB на VM должен совпадать с исходным. Проверьте настройки и подключение папки.")
    return enabled


def verify_config(runtime_file):
    runtime = read_runtime(runtime_file)
    services = json.load(sys.stdin)["services"]
    app = services["app"]["environment"]
    if SMB in runtime and parse_smb(app.get(SMB, "false")) != runtime[SMB]:
        raise ValueError("Режим SMB в Compose отличается от исходного.")
    storage = services["minio"]["environment"]
    check_minio_credentials(storage, app)
    root_keys = set()
    source_user, source_password = runtime["MINIO_ROOT_USER"], runtime["MINIO_ROOT_PASSWORD"]
    for prefix in STORAGE_PREFIXES:
        access, secret = f"{prefix}_ACCESS_KEY", f"{prefix}_SECRET_KEY"
        if access not in runtime and secret not in runtime:
            continue
        if runtime.get(access, source_user) == source_user and runtime.get(secret, source_password) == source_password:
            root_keys.update((access, secret))
    keys = [*BUCKETS, *(key for key in STORAGE_SETTINGS if key in runtime or key in root_keys)]
    if strong_key(runtime["APP_KEY"]):
        keys.append("APP_KEY")
    for key in keys:
        if key in root_keys or (key in STORAGE_CREDENTIALS and local_minio_default(runtime[key])):
            if app.get(key) != storage[STORAGE_CREDENTIALS[key]]:
                raise ValueError(f"{key} на VM должен соответствовать действующим ключам MinIO.")
            continue
        if app.get(key) != runtime[key]:
            raise ValueError(f"{key} на VM должен совпадать с исходным значением.")


if __name__ == "__main__":
    try:
        command, *args = sys.argv[1:]
        if command == "capture":
            capture(Path(args[0]))
        elif command == "manifest":
            stage = Path(args[0])
            with tarfile.open(stage / "storage.tar.gz", "r|gz") as archive:
                for member in archive:
                    validate_storage_member(member)
            write_manifest(stage)
        elif command == "unpack":
            unpack(Path(args[0]), Path(args[1]))
        elif command == "prepare":
            prepare_config(Path(args[0]), Path(args[1]), args[2], *args[3:])
        elif command == "smb-mode":
            print(smb_mode(Path(args[0]), Path(args[1])))
        elif command == "verify":
            verify_config(Path(args[0]))
        elif command == "check-minio":
            services = json.load(sys.stdin)["services"]
            check_minio_credentials(services["minio"]["environment"], services["app"]["environment"])
        else:
            raise ValueError("Неизвестная команда.")
    except (OSError, EOFError, KeyError, TypeError, ValueError, tarfile.TarError) as error:
        sys.exit(f"Перенос: {error}")
