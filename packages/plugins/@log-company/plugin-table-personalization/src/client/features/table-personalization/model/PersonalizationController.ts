/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { observable } from '@formily/reactive';
import type { ColumnSettings, TableIdentity, TablePersonalization } from '../../../../shared/contracts';
import { record } from '../../../../shared/contracts';
import type { PersonalizationApi } from '../api/TablePersonalizationApi';

export class PersonalizationController {
  readonly state = observable({
    data: null as TablePersonalization | null,
    isLoading: false,
    isSaving: false,
    error: '',
    widthError: '',
    isSavingWidth: false,
    previewWidths: {} as Record<string, number | null>,
  });
  private identity?: TableIdentity;
  private ownerKey = '';
  private generation = 0;
  private requestNumber = 0;
  private widthQueue: Promise<boolean> = Promise.resolve(true);
  private widthWrites = 0;
  private previewVersion = new Map<string, number>();

  constructor(
    private readonly api: PersonalizationApi,
    private readonly prepare?: (
      data: TablePersonalization,
      isCurrent: () => boolean,
      commit?: () => Promise<void>,
    ) => Promise<void>,
    private readonly onStop?: () => void,
  ) {}

  matches(identity: TableIdentity, ownerKey: string): boolean {
    return ownerKey === this.ownerKey && JSON.stringify(identity) === JSON.stringify(this.identity);
  }

  // Width updates replace the data object without starting a new layout request.
  get layoutRevision(): string {
    return `${this.generation}:${this.requestNumber}`;
  }

  async activate(identity: TableIdentity, ownerKey: string): Promise<void> {
    if (this.matches(identity, ownerKey)) return;
    this.stop();
    this.identity = identity;
    this.ownerKey = ownerKey;
    await this.reload();
  }

  stop(): void {
    this.generation++;
    this.identity = undefined;
    this.ownerKey = '';
    this.state.data = null;
    this.state.isLoading = false;
    this.state.isSaving = false;
    this.state.error = '';
    this.state.widthError = '';
    this.state.previewWidths = {};
    this.state.isSavingWidth = false;
    this.widthWrites = 0;
    this.previewVersion.clear();
    this.widthQueue = Promise.resolve(true);
    this.onStop?.();
  }

  async reload(waitForWidths = true): Promise<void> {
    const waitingGeneration = this.generation;
    if (waitForWidths && this.state.isSavingWidth) await this.widthQueue;
    if (waitingGeneration !== this.generation) return;
    if (!this.identity) return;
    const generation = this.generation;
    const request = ++this.requestNumber;
    this.state.isLoading = true;
    this.state.error = '';
    try {
      const data = await this.api.get(this.identity);
      const isCurrent = () => generation === this.generation && request === this.requestNumber;
      if (isCurrent()) {
        await this.prepare?.(data, isCurrent);
        if (isCurrent()) this.state.data = data;
      }
    } catch (error) {
      if (generation === this.generation && request === this.requestNumber) {
        this.state.error = 'Не удалось загрузить настройки колонок. Повторите попытку';
      }
    } finally {
      if (generation === this.generation && request === this.requestNumber) this.state.isLoading = false;
    }
  }

  async save(settings: ColumnSettings): Promise<boolean> {
    return this.mutate(settings);
  }

  async restore(settings: ColumnSettings, loadRows?: () => Promise<void>): Promise<boolean> {
    return this.mutate(settings, true, loadRows);
  }

  async reset(loadRows?: () => Promise<void>): Promise<boolean> {
    return this.mutate(null, false, loadRows);
  }

  canResize(columnUid: string): boolean {
    const data = this.state.data;
    return Boolean(
      data &&
        !this.state.isLoading &&
        !this.state.isSaving &&
        (data.resizableColumnUids || data.columns.map((column) => column.uid)).includes(columnUid),
    );
  }

  getWidth(columnUid: string, defaultWidth: number): number {
    const preview = this.state.previewWidths[columnUid];
    return preview !== undefined
      ? preview ?? defaultWidth
      : this.state.data?.settings?.columnWidths?.[columnUid] ?? defaultWidth;
  }

  previewWidth(columnUid: string, width: number | null): void {
    this.previewVersion.set(columnUid, (this.previewVersion.get(columnUid) || 0) + 1);
    this.state.previewWidths[columnUid] = width;
  }

  cancelWidthPreview(columnUid: string): void {
    this.previewVersion.set(columnUid, (this.previewVersion.get(columnUid) || 0) + 1);
    delete this.state.previewWidths[columnUid];
  }

  changeWidth(columnUid: string, width: number | null): Promise<boolean> {
    if (!this.identity || !this.canResize(columnUid)) return Promise.resolve(false);
    const identity = this.identity;
    const generation = this.generation;
    this.previewWidth(columnUid, width);
    const version = this.previewVersion.get(columnUid);
    this.widthWrites++;
    this.state.isSavingWidth = true;
    this.state.widthError = '';
    const persist = async (): Promise<boolean> => {
      if (generation !== this.generation || !this.state.data) return false;
      try {
        const data = await this.api.width(identity, columnUid, width, this.state.data.schemaSignature);
        if (generation !== this.generation) return false;
        const previous = this.state.data.settings;
        if (
          JSON.stringify([previous?.columnOrder, previous?.hiddenColumnUids]) !==
          JSON.stringify([data.settings?.columnOrder, data.settings?.hiddenColumnUids])
        ) {
          await this.prepare?.(data, () => generation === this.generation);
          if (generation !== this.generation) return false;
        }
        this.state.data = data;
        return true;
      } catch (error) {
        if (generation !== this.generation) return false;
        if (record(record(error).response).status === 409) await this.reload(false);
        if (generation !== this.generation) return false;
        this.state.widthError = 'Не удалось сохранить ширину колонки. Повторите изменение';
        return false;
      } finally {
        if (generation === this.generation) {
          if (version === this.previewVersion.get(columnUid)) delete this.state.previewWidths[columnUid];
          this.widthWrites--;
          this.state.isSavingWidth = this.widthWrites > 0;
        }
      }
    };
    this.widthQueue = this.widthQueue.then(persist, persist);
    return this.widthQueue;
  }

  private async mutate(
    settings: ColumnSettings | null,
    shouldRestore = false,
    loadRows?: () => Promise<void>,
  ): Promise<boolean> {
    const waitingGeneration = this.generation;
    if (this.state.isSavingWidth) await this.widthQueue;
    if (waitingGeneration !== this.generation) return false;
    if (!this.identity || !this.state.data || this.state.isSaving || this.state.isLoading) return false;
    const generation = this.generation;
    const request = ++this.requestNumber;
    this.state.isSaving = true;
    this.state.error = '';
    const identity = this.identity;
    const current = this.state.data;
    const isCurrent = () => generation === this.generation && request === this.requestNumber;
    const persist = () => {
      if (!settings) return this.api.reset(identity);
      return shouldRestore
        ? this.api.restore(identity, settings, current.schemaSignature)
        : this.api.save(identity, settings, current.schemaSignature);
    };
    let loadingRows = false;
    try {
      let data: TablePersonalization | undefined;
      if (loadRows) {
        // Stage the template fields before the query, then persist only after it succeeds.
        const commit = async () => {
          loadingRows = true;
          await loadRows();
          loadingRows = false;
          if (isCurrent()) data = await persist();
        };
        if (this.prepare) await this.prepare({ ...current, settings }, isCurrent, commit);
        else await commit();
      } else {
        data = await persist();
        if (isCurrent()) await this.prepare?.(data, isCurrent);
      }
      if (!isCurrent() || !data) return false;
      this.state.data = data;
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      if (loadingRows) throw error;
      if (record(record(error).response).status === 409) {
        await this.reload();
        if (generation !== this.generation) return false;
        this.state.error = 'Состав или права на колонки изменились. Проверьте список и повторите сохранение';
      } else {
        this.state.error = 'Не удалось сохранить настройки колонок. Изменения в окне сохранены';
      }
      return false;
    } finally {
      if (generation === this.generation) this.state.isSaving = false;
    }
  }
}
