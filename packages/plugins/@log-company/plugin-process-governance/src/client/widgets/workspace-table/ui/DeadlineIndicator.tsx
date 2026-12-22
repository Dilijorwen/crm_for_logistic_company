/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { ClockCircleOutlined } from '@ant-design/icons';
import type { TableBlockModel } from '@nocobase/client';
import { Button, Tooltip, theme } from 'antd';
import dayjs from 'dayjs';
import React, { useEffect, useState } from 'react';
import type { WorkspaceRow } from '../../../../shared/workspace';
import { openWorkspaceRun } from '../../../features/workspace-actions';

function localDay() {
  return dayjs().format('YYYY-MM-DD');
}

export function useLocalDay() {
  const [day, setDay] = useState(localDay);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function refresh() {
      clearTimeout(timer);
      setDay(localDay());
      const now = dayjs();
      timer = setTimeout(refresh, now.add(1, 'day').startOf('day').diff(now) + 100);
    }
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return day;
}

export function deadlineToday(row: WorkspaceRow, today: string) {
  const periods = [];
  if (row.additional_check_response_deadline === today) periods.push(10);
  if (row.additional_check_response_deadline_60_days === today) periods.push(60);
  if (!periods.length) return;
  return (
    'Срок ответа сегодня · ' + dayjs(today).format('DD.MM.YYYY') + ' · Проверка (' + periods.join(' и ') + ' дней)'
  );
}

interface DeadlineProps {
  table: TableBlockModel;
  rowId: string;
  runId: string;
  due: string;
}

export function DeadlineIndicator({ table, rowId, runId, due }: DeadlineProps) {
  const { token } = theme.useToken();
  return (
    <Tooltip title={due}>
      <Button
        type="text"
        size="small"
        style={{ color: token.colorWarningText }}
        aria-label={due}
        icon={<ClockCircleOutlined />}
        onClick={(event) => {
          event.stopPropagation();
          return openWorkspaceRun(table, runId, rowId);
        }}
      />
    </Tooltip>
  );
}
