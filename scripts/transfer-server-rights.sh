#!/usr/bin/env bash
set -Eeuo pipefail
cd /opt/log-company
COMPOSE=(docker compose --env-file .env.production -f deploy/docker-compose.vm.yml)
STAGE_DB=nocobase_rights_stage_h1ntzt8i
TABLES=(roles rolesResources rolesResourcesActions rolesResourcesScopes dataSourcesRoles dataSourcesRolesResources dataSourcesRolesResourcesActions dataSourcesRolesResourcesScopes rolesDesktopRoutes rolesMobileRoutes rolesUischemas uiButtonSchemasRoles process_document_section_rules)
BACKUP=$(umask 077; mktemp -d backups/before-rights-import-XXXXXXXX)
echo "Резервная копия: $BACKUP"
(umask 077; "${COMPOSE[@]}" exec -T postgres sh -ec 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' </dev/null > "$BACKUP/nocobase.dump")
test -s "$BACKUP/nocobase.dump"
"${COMPOSE[@]}" exec -T postgres pg_restore --list < "$BACKUP/nocobase.dump" > /dev/null
(cd "$BACKUP" && sha256sum nocobase.dump > SHA256SUMS && sha256sum -c SHA256SUMS)
owner_query="$(cat <<'SQL'
SELECT 'user' AS kind, CAST(id AS text) AS owner_id,
       CASE WHEN "createdAt" IS NOT NULL AND COALESCE(NULLIF(trim(username),''), NULLIF(trim(email),''), NULLIF(trim(phone),'')) IS NOT NULL
                 AND count(*) OVER (PARTITION BY username, email, phone) = 1
            THEN encode(sha256(convert_to(CAST(jsonb_build_array(username, email, phone, "createdAt") AS text),'UTF8')),'hex')
       END AS identity_key
FROM public.users
UNION ALL
SELECT 'company', CAST(id AS text),
       CASE WHEN "createdAt" IS NOT NULL AND NULLIF(trim(name),'') IS NOT NULL
                 AND count(*) OVER (PARTITION BY lower(trim(name))) = 1
            THEN encode(sha256(convert_to(CAST(jsonb_build_array(name, "createdAt") AS text),'UTF8')),'hex')
       END
FROM public.our_companies
SQL
)"
(
  set -Eeuo pipefail
  printf '%s\n' 'BEGIN;'
  for table in "${TABLES[@]}"; do
    printf 'CREATE TEMP TABLE "%s" (LIKE public."%s") ON COMMIT DROP;\n' "$table" "$table"
    printf 'COPY pg_temp."%s" FROM STDIN;\n' "$table"
    "${COMPOSE[@]}" exec -T -e CHECK_DB="$STAGE_DB" -e COPY_TABLE="$table" postgres sh -ec 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$CHECK_DB" -c "COPY public.\"$COPY_TABLE\" TO STDOUT"' </dev/null
    printf '\\.\n'
  done
  printf '%s\n' 'CREATE TEMP TABLE source_owners (kind text, owner_id text, identity_key text, PRIMARY KEY(kind, owner_id)) ON COMMIT DROP;' 'COPY pg_temp.source_owners FROM STDIN;'
  printf 'COPY (%s) TO STDOUT;\n' "$owner_query" | "${COMPOSE[@]}" exec -T -e CHECK_DB="$STAGE_DB" postgres sh -ec 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$CHECK_DB"'
  printf '\\.\n'
  printf '%s\n' 'LOCK TABLE public.users, public.our_companies IN SHARE MODE;'
  printf 'CREATE TEMP TABLE target_owners ON COMMIT DROP AS %s;\n' "$owner_query"
  cat <<'SQL'
LOCK TABLE public.roles, public."rolesUsers", public."rolesResources", public."rolesResourcesActions", public."rolesResourcesScopes", public."dataSourcesRoles", public."dataSourcesRolesResources", public."dataSourcesRolesResourcesActions", public."dataSourcesRolesResourcesScopes", public."rolesDesktopRoutes", public."rolesMobileRoutes", public."rolesUischemas", public."uiButtonSchemasRoles", public.process_document_section_rules IN SHARE ROW EXCLUSIVE MODE;
DO $check$
BEGIN
  IF EXISTS (
    WITH referenced AS (
      SELECT 'company' AS kind, split_part(r.id, ':', 2) AS owner_id
      FROM pg_temp.process_document_section_rules r
      WHERE r.id NOT LIKE 'pattern:%' AND split_part(r.id, ':', 2) <> 'all'
      UNION
      SELECT 'user', item ->> 'subject'
      FROM pg_temp.process_document_section_rules r, jsonb_array_elements(r.rules) AS item
      WHERE item ->> 'kind' = 'user'
    )
    SELECT 1 FROM referenced r
    LEFT JOIN pg_temp.source_owners s USING (kind, owner_id)
    LEFT JOIN pg_temp.target_owners t USING (kind, owner_id)
    WHERE s.identity_key IS NULL OR t.identity_key IS NULL OR s.identity_key <> t.identity_key
  ) THEN
    RAISE EXCEPTION 'Не удалось однозначно сопоставить сотрудников или компании в правах на файлы. Перенос отменён.';
  END IF;
  IF EXISTS (SELECT name FROM pg_temp.roles EXCEPT SELECT name FROM public.roles) OR EXISTS (SELECT name FROM public.roles EXCEPT SELECT name FROM pg_temp.roles) THEN
    RAISE EXCEPTION 'Списки ролей отличаются; перенос отменён';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public."desktopRoutes" WHERE id = 398562666283008) OR NOT EXISTS (SELECT 1 FROM public."desktopRoutes" WHERE id = 398562666283009) THEN
    RAISE EXCEPTION 'Серверная страница «Файлы» не найдена';
  END IF;
END
$check$;
UPDATE pg_temp."rolesDesktopRoutes" SET "desktopRouteId" = CASE "desktopRouteId" WHEN 398395330789376 THEN 398562666283008 WHEN 398395332886528 THEN 398562666283009 ELSE "desktopRouteId" END;
DO $check$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_temp."rolesDesktopRoutes" p LEFT JOIN public."desktopRoutes" r ON r.id = p."desktopRouteId" WHERE r.id IS NULL) THEN
    RAISE EXCEPTION 'Есть права на отсутствующие страницы; перенос отменён';
  END IF;
END
$check$;
UPDATE public.roles t SET "updatedAt"=s."updatedAt", title=s.title, description=s.description, strategy=s.strategy, "default"=s."default", hidden=s.hidden, "allowConfigure"=s."allowConfigure", "allowNewMenu"=s."allowNewMenu", snippets=s.snippets, sort=s.sort, "allowNewMobileMenu"=s."allowNewMobileMenu", "allowNewAiEmployee"=s."allowNewAiEmployee" FROM pg_temp.roles s WHERE t.name=s.name;
DELETE FROM public."rolesResourcesActions";
DELETE FROM public."rolesResourcesScopes";
DELETE FROM public."rolesResources";
DELETE FROM public."dataSourcesRolesResourcesActions";
DELETE FROM public."dataSourcesRolesResourcesScopes";
DELETE FROM public."dataSourcesRolesResources";
DELETE FROM public."dataSourcesRoles";
DELETE FROM public."rolesDesktopRoutes";
DELETE FROM public."rolesMobileRoutes";
DELETE FROM public."rolesUischemas";
DELETE FROM public."uiButtonSchemasRoles";
DELETE FROM public.process_document_section_rules;
INSERT INTO public."rolesResources" SELECT * FROM pg_temp."rolesResources";
INSERT INTO public."rolesResourcesScopes" SELECT * FROM pg_temp."rolesResourcesScopes";
INSERT INTO public."rolesResourcesActions" SELECT * FROM pg_temp."rolesResourcesActions";
INSERT INTO public."dataSourcesRoles" SELECT * FROM pg_temp."dataSourcesRoles";
INSERT INTO public."dataSourcesRolesResources" SELECT * FROM pg_temp."dataSourcesRolesResources";
INSERT INTO public."dataSourcesRolesResourcesScopes" SELECT * FROM pg_temp."dataSourcesRolesResourcesScopes";
INSERT INTO public."dataSourcesRolesResourcesActions" SELECT * FROM pg_temp."dataSourcesRolesResourcesActions";
INSERT INTO public."rolesDesktopRoutes" SELECT * FROM pg_temp."rolesDesktopRoutes";
INSERT INTO public."rolesMobileRoutes" SELECT * FROM pg_temp."rolesMobileRoutes";
INSERT INTO public."rolesUischemas" SELECT * FROM pg_temp."rolesUischemas";
INSERT INTO public."uiButtonSchemasRoles" SELECT * FROM pg_temp."uiButtonSchemasRoles";
INSERT INTO public.process_document_section_rules SELECT * FROM pg_temp.process_document_section_rules;
COMMIT;
SELECT (SELECT count(*) FROM public.users) AS users, (SELECT count(*) FROM public.roles) AS roles, (SELECT count(*) FROM public."rolesUsers") AS role_memberships, (SELECT count(*) FROM public.process_document_section_rules) AS file_section_rules;
SQL
) | "${COMPOSE[@]}" exec -T postgres sh -ec 'psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -P pager=off'
echo 'Перезапускаем приложение...'
"${COMPOSE[@]}" restart app </dev/null
echo "Перенос выполнен. Резервная копия: $BACKUP"
