/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachPermitTableClipboard, formatPermitTableClipboard } from '../permitTableClipboard';

describe('permit table clipboard', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('retains the structure, empty cells and full text in both clipboard formats', () => {
    expect(
      formatPermitTableClipboard([
        ['a\tb', '<b>&'],
        ['строка\nпродолжение', ''],
      ]),
    ).toEqual({
      plain: '"a\tb"\t<b>&\r\n"строка\nпродолжение"\t',
      html: '<table><tr><td>a\tb</td><td>&lt;b&gt;&amp;</td></tr><tr><td>строка<br>продолжение</td><td></td></tr></table>',
    });
  });

  it('copies a range in visible column order without copying actions or swallowing a normal document click', async () => {
    const root = document.createElement('div');
    root.tabIndex = 0;
    root.innerHTML = `<table><thead><tr>
      <th></th><th class="lc-permit-copy-cell">ID</th><th class="lc-permit-copy-cell">Номер</th>
      </tr></thead><tbody>
      <tr data-row-key="r1"><td>checkbox</td><td class="lc-permit-copy-cell">97161</td>
      <td class="lc-permit-copy-cell"><button>ТР ТС 022/2011</button></td><td>Настройки</td></tr>
      <tr data-row-key="r2"><td>checkbox</td><td class="lc-permit-copy-cell">17</td>
      <td class="lc-permit-copy-cell">ТР ТС 008/2011</td><td>Настройки</td></tr>
      </tbody></table>`;
    document.body.append(root);
    const copied: Array<Record<string, Blob>> = [];
    class TestClipboardItem {
      constructor(formats: Record<string, Blob>) {
        copied.push(formats);
      }
    }
    vi.stubGlobal('ClipboardItem', TestClipboardItem);
    const write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { write } });
    const feedback = vi.fn();
    const dispose = attachPermitTableClipboard(root, feedback);
    const first = root.querySelector('tbody td.lc-permit-copy-cell');
    const last = root.querySelector('tr[data-row-key="r2"] td.lc-permit-copy-cell:nth-child(3)');
    const link = root.querySelector('button');
    if (!first || !last || !link) throw new Error('Fixture table is incomplete');
    const showCard = vi.fn();
    link.addEventListener('click', showCard);
    function pointer(element: Element, event: string): void {
      const action = new MouseEvent(event, { bubbles: true });
      Object.defineProperty(action, 'pointerId', { value: 1 });
      element.dispatchEvent(action);
    }

    pointer(link, 'pointerdown');
    pointer(link, 'pointerup');
    link.click();
    expect(showCard).toHaveBeenCalledOnce();
    expect(write).not.toHaveBeenCalled();

    pointer(first, 'pointerdown');
    pointer(last, 'pointermove');
    pointer(last, 'pointerup');
    link.click();
    expect(showCard).toHaveBeenCalledOnce();
    expect(root.querySelectorAll('[data-permit-selected]')).toHaveLength(4);
    expect(write).toHaveBeenCalledOnce();
    const content = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(copied[0]['text/plain']);
    });
    expect(content).toEqual('97161\tТР ТС 022/2011\r\n17\tТР ТС 008/2011');
    expect(feedback).toHaveBeenCalledWith('Скопировано · 2 × 2');

    dispose();
    expect(root.querySelector('[data-permit-selected]')).toBeNull();
  });
});
