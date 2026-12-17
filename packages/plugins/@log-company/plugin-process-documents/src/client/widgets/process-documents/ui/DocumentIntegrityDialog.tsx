/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Modal, Space, Table, Tabs, Typography, Upload, message } from 'antd';
import { getDocumentErrorText, type ProcessDocumentsApi } from '../../../entities/process-document';
import type { DocumentEvent, IntegrityFinding, IntegrityIssue } from '../../../../contracts/documentIntegrity';

export const issueText: Record<IntegrityIssue, string> = {
  missingFile: 'Файл отсутствует на диске.',
  missingFolder: 'Сетевая папка отсутствует. Записи документов сохранены.',
  denied: 'Хранилище отказало CRM в доступе. Проверьте права SMB.',
  disabled: 'Режим SMB отключён. Сетевые документы сохранены в реестре CRM.',
  offline: 'Нет связи с сетевым хранилищем или не подтверждён подключённый ресурс.',
  unreadable: 'Не удалось прочитать файл. Проверьте формат, размер и имя.',
  invalidRecord: 'Проверьте владельца документа, путь и права в CRM.',
};

const eventText: Record<DocumentEvent['kind'], string> = {
  missingFile: 'Обнаружена пропажа файла',
  missingFolder: 'Обнаружена пропажа папки',
  returned: 'Файл снова доступен',
  deleted: 'Удаление',
  renamed: 'Переименование',
  restored: 'Восстановление из копии',
  forgotten: 'Удаление записи',
};

function ownerTitle(owner: string) {
  const [type, id] = owner.split(':');
  const titles: Record<string, string> = { company: 'Компания', shipment: 'Поставка', run: 'Рейс', cargo: 'Карго' };
  return titles[type] && id ? titles[type] + ' №' + id : 'Владелец не определён';
}

function DocumentHistory({ api }: { api: ProcessDocumentsApi }) {
  const [rows, setRows] = useState<DocumentEvent[]>([]);
  const [before, setBefore] = useState<string>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (cursor?: string) => {
      setLoading(true);
      setError(undefined);
      try {
        const { events, next } = await api.documentEvents(cursor);
        setRows((previous) => (cursor ? [...previous, ...events] : events));
        setBefore(next);
      } catch (reason) {
        setError(getDocumentErrorText(reason, 'Не удалось прочитать журнал.'));
      } finally {
        setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    load();
  }, [load]);

  return (
    <>
      {error && <Alert type="error" message={error} />}
      <Table<DocumentEvent>
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={rows}
        pagination={false}
        scroll={{ x: 640, y: 360 }}
        locale={{ emptyText: 'Событий пока нет' }}
        columns={[
          { title: 'Дата', render: (_, row) => new Date(row.occurredAt).toLocaleString('ru-RU') },
          { title: 'Событие', render: (_, row) => eventText[row.kind] },
          {
            title: 'Документ или папка',
            render: (_, row) => (
              <>
                {ownerTitle(row.owner)} · {row.target === 'folder' ? 'Папка' : 'Файл'} №{row.targetId}
                <br />
                {row.title}
                {row.nextTitle && ' → ' + row.nextTitle}
              </>
            ),
          },
          { title: 'Инициатор проверки или действия', render: (_, row) => '№' + row.actorId },
        ]}
      />
      {(before || error) && (
        <Button disabled={loading} onClick={() => load(before)}>
          {error ? 'Повторить' : 'Показать ещё'}
        </Button>
      )}
    </>
  );
}

export function DocumentIntegrityDialog({
  api,
  documentId,
  onChanged,
  onClose,
}: {
  api: ProcessDocumentsApi;
  documentId?: string;
  onChanged(): void;
  onClose(): void;
}) {
  const [modal, holder] = Modal.useModal();
  const [tab, setTab] = useState('check');
  const [rows, setRows] = useState<IntegrityFinding[]>([]);
  const [checked, setChecked] = useState<number>();
  const [error, setError] = useState<string>();
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController>();
  const busy = useRef(false);

  const scan = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError(undefined);
    setScanning(true);
    setChecked(0);
    setRows([]);
    try {
      let after: string | undefined;
      do {
        const page = await api.checkIntegrity(documentId ? { documentId } : { after }, controller.signal);
        if (controller.signal.aborted) return;
        setChecked((count) => (count ?? 0) + page.checked);
        if (page.issues.length) setRows((previous) => [...previous, ...page.issues]);
        after = page.next;
      } while (after && !documentId);
    } catch (reason) {
      if (!controller.signal.aborted) setError(getDocumentErrorText(reason, 'Проверка прервана. Повторите попытку.'));
    } finally {
      if (!controller.signal.aborted) setScanning(false);
    }
  }, [api, documentId]);

  useEffect(() => {
    if (documentId) scan();
    return () => request.current?.abort();
  }, [documentId, scan]);

  function confirm(row: IntegrityFinding, file?: File) {
    const { id, version, title, size } = row;
    if (!version || busy.current) return;
    if (file && (file.name !== title || file.size !== size)) {
      message.error('Выберите исходную копию с тем же именем и размером.');
      return;
    }
    modal.confirm({
      title: file ? 'Восстановить документ из копии?' : 'Удалить запись о пропавшем файле?',
      content: (
        <>
          <p>
            {[ownerTitle(row.owner), ...row.folders, title].join(' / ')} · №{id}
          </p>
          {file
            ? 'CRM создаст недостающие папки и сохранит исходный ID. Убедитесь, что выбрана верная копия.'
            : 'Убедитесь, что файл не перемещён и восстановление не требуется. Запись исчезнет из CRM без возможности отмены. Файлы на диске затронуты не будут.'}
        </>
      ),
      okText: file ? 'Восстановить' : 'Удалить запись',
      okButtonProps: { danger: !file },
      cancelText: 'Отмена',
      onOk: async () => {
        if (busy.current) return;
        busy.current = true;
        setSaving(true);
        setError(undefined);
        try {
          if (file) await api.restoreMissing(id, version, file);
          else await api.forgetMissing(id, version);
          setRows((previous) => previous.filter((item) => item.id !== id));
          message.success(file ? 'Файл восстановлен.' : 'Запись удалена.');
          onChanged();
        } catch (reason) {
          setError(getDocumentErrorText(reason, 'Не удалось сохранить изменения. Повторите проверку.'));
        } finally {
          busy.current = false;
          setSaving(false);
        }
      },
    });
  }

  const check = (
    <>
      <Space wrap style={{ marginBottom: 12 }}>
        <Button type="primary" loading={scanning} disabled={saving} onClick={scan}>
          {checked === undefined ? 'Проверить все документы' : 'Проверить повторно'}
        </Button>
        <Typography.Text aria-live="polite">
          {checked === undefined
            ? 'Проверка охватывает документы SMB компаний, рейсов, поставок и карго.'
            : `Проверено документов — ${checked}. Проблем — ${rows.length}.`}
        </Typography.Text>
      </Space>
      {error && <Alert type="error" showIcon message={error} />}
      {checked !== undefined && !scanning && !error && !rows.length && (
        <Alert type="success" showIcon message="Не осталось выявленных проблем." />
      )}
      {!!rows.length && (
        <Table<IntegrityFinding>
          size="small"
          rowKey="id"
          dataSource={rows}
          scroll={{ x: 590 }}
          pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }}
          columns={[
            {
              title: 'Документ',
              render: (_, row) => (
                <>
                  <strong>
                    {row.title || 'Документ'} №{row.id}
                  </strong>
                  <br />
                  {[ownerTitle(row.owner), ...row.folders].join(' / ')}
                  <br />
                  {!!row.title && <Typography.Text type="secondary">{row.size} байт</Typography.Text>}
                </>
              ),
            },
            { title: 'Результат', render: (_, row) => issueText[row.reason] },
            {
              title: 'Действия',
              render: (_, row) =>
                row.version ? (
                  <Space direction="vertical" size={4}>
                    <Upload
                      showUploadList={false}
                      disabled={saving || scanning}
                      beforeUpload={(file) => {
                        confirm(row, file);
                        return false;
                      }}
                    >
                      <Button disabled={saving || scanning}>Восстановить из копии</Button>
                    </Upload>
                    <Button danger disabled={saving || scanning} onClick={() => confirm(row)}>
                      Удалить запись
                    </Button>
                  </Space>
                ) : (
                  <Typography.Text type="secondary">Изменения недоступны</Typography.Text>
                ),
            },
          ]}
        />
      )}
    </>
  );

  return (
    <Modal
      title="Проверка документов"
      open
      width={880}
      footer={null}
      onCancel={onClose}
      closable={!saving}
      keyboard={!saving}
      maskClosable={!saving}
    >
      {holder}
      {documentId ? (
        check
      ) : (
        <Tabs
          activeKey={tab}
          onChange={setTab}
          items={[
            { key: 'check', label: 'Целостность файлов', children: check },
            {
              key: 'history',
              label: 'Журнал операций',
              disabled: saving,
              children: tab === 'history' && <DocumentHistory api={api} />,
            },
          ]}
        />
      )}
    </Modal>
  );
}
