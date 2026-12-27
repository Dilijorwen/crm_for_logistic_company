/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

import { createHash, type Hash } from 'node:crypto';
import { constants, createReadStream, createWriteStream, type BigIntStats, type Stats } from 'node:fs';
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
  utimes,
  type FileHandle,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { inspectUpload, InvalidUploadError } from '@log-company/plugin-file-storage';
import { documentTransfer } from './documentTransfer';
import type {
  CanCreateFolder,
  DocumentShare,
  RegisterFolderRollback,
  SharedDocumentFile,
  SharedEntryChange,
  SharedFileRollback,
  SharedFileVersion,
} from '../../application/ports/DocumentShare';
import { ProcessDocumentsError } from '../../domain/documents/DocumentErrors';
import { isDocumentNameSegment } from '../../domain/documents/DocumentName';

const marker = '.crm-smb-share';

function isName(name: string): boolean {
  return (
    isDocumentNameSegment(name) &&
    Buffer.byteLength(name) <= 255 &&
    !/[<>:"|?*]|[. ]$/.test(name) &&
    !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name) &&
    !name.startsWith('.') &&
    !name.startsWith('~$')
  );
}

function errorCode(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error ? String(error.code) : undefined;
}

function unavailable(): ProcessDocumentsError {
  return new ProcessDocumentsError('DOCUMENT_SHARE_UNAVAILABLE', 'Сетевая папка документов недоступна.');
}

export async function readSharedFileVersion(
  target: string | FileHandle,
  stat: BigIntStats,
): Promise<SharedFileVersion> {
  const size = Number(stat.size);
  if (!stat.isFile() || !Number.isSafeInteger(size)) throw unavailable();
  const modified = stat.mtime.getTime();
  if (stat.ino && stat.birthtimeNs && stat.ctimeNs) {
    const identity = [stat.ino, stat.birthtimeNs, stat.ctimeNs, stat.mtimeNs].join(':');
    return { size, modified, identity };
  }
  // Some SMB servers report no file ID or creation time.
  return { size, modified, identity: await contentIdentity(target, stat) };
}

async function contentIdentity(target: string | FileHandle, stat: BigIntStats) {
  const size = Number(stat.size);
  // Read in bounded chunks, using positional reads so an already open download still starts at byte zero.
  const file =
    typeof target === 'string'
      ? await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      : target;
  try {
    const digest = createHash('sha256');
    const buffer = Buffer.alloc(64 * 1024);
    for (let offset = 0; offset < size; ) {
      const { bytesRead } = await file.read(buffer, 0, Math.min(size - offset, buffer.length), offset);
      if (!bytesRead) throw changed();
      digest.update(buffer.subarray(0, bytesRead));
      offset += bytesRead;
    }
    const after = await file.stat({ bigint: true });
    if (
      !after.isFile() ||
      after.dev !== stat.dev ||
      (stat.ino && after.ino !== stat.ino) ||
      after.size !== stat.size ||
      after.mtimeNs !== stat.mtimeNs ||
      after.ctimeNs !== stat.ctimeNs
    )
      throw changed();
    return 'sha256:' + digest.digest('hex');
  } finally {
    if (typeof target === 'string') await file.close();
  }
}

function changed() {
  return new ProcessDocumentsError('DOCUMENT_ACCESS_CONFLICT', 'Документ изменён в сетевой папке.');
}

export class MountedDocumentShare implements DocumentShare {
  constructor(
    private readonly mount: string,
    private readonly identityFile?: string,
  ) {}

  async inspect(segments: readonly string[]) {
    this.validate(segments);
    return this.run(async () => {
      const parent = await this.directory(segments.slice(0, -1), 'optional');
      if (!parent) return 'missingFolder' as const;
      const title = segments[segments.length - 1];
      const matches = (await readdir(parent)).filter((name) => name.toLowerCase() === title.toLowerCase());
      if (!matches.length) return 'missingFile' as const;
      if (matches.length !== 1) return 'unreadable' as const;
      return (await this.inspectFile(parent, matches[0])) ?? ('unreadable' as const);
    });
  }

  private async inspectFile(directory: string, title: string): Promise<SharedDocumentFile | undefined> {
    const path = join(directory, title);
    const stat = await lstat(path, { bigint: true });
    if (!stat.isFile() || !Number.isSafeInteger(Number(stat.size))) return;
    const { size, identity } = await readSharedFileVersion(path, stat);
    try {
      const mimeType = await inspectUpload({ path, originalName: title, size }, documentTransfer);
      return { title, size, updatedAt: stat.mtime, mimeType, identity };
    } catch (error) {
      if (!(error instanceof InvalidUploadError)) throw error;
    }
  }

  async list(segments: readonly string[]): ReturnType<DocumentShare['list']> {
    return this.run(async () => {
      const directory = await this.directory(segments, 'optional');
      if (!directory) return { exists: false, files: [], present: [] };
      const files: SharedDocumentFile[] = [];
      const present: string[] = [];
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (!isName(entry.name)) continue;
        present.push(entry.name);
        if (!entry.isFile()) continue;
        try {
          const file = await this.inspectFile(directory, entry.name);
          if (file) files.push(file);
        } catch (error) {
          if (!['EACCES', 'EPERM', 'ENOENT'].includes(errorCode(error) ?? '')) throw error;
          // The name was observed. Never treat a failed read as evidence that the file is gone.
        }
      }
      return { exists: true, files, present };
    });
  }

  async ensureFolder(
    segments: readonly string[],
    canCreate: CanCreateFolder,
    onRollback?: RegisterFolderRollback,
  ): Promise<boolean> {
    return !!(await this.run(() => this.directory(segments, canCreate, onRollback)));
  }

  async store(segments: readonly string[], source: string, canCreate: CanCreateFolder = async () => true) {
    this.validate(segments);
    const title = segments[segments.length - 1];
    const parents = segments.slice(0, -1);
    return this.run(async () => {
      const directory = await this.directory(parents, canCreate);
      if (!directory) throw unavailable();
      const path = join(directory, title);
      const file = await open(path, 'wx+', 0o600);
      let owned: SharedFileVersion | undefined;
      const copy = async () => {
        let original: BigIntStats;
        try {
          const contents: AsyncIterable<Buffer> = createReadStream(source);
          for await (const chunk of contents) await file.writeFile(chunk);
          await file.sync();
        } finally {
          // Even a partial write belongs to our descriptor. The path may already name another file.
          original = await file.stat({ bigint: true });
          owned = await readSharedFileVersion(file, original);
        }
        const current = await lstat(path, { bigint: true });
        if (
          !current.isFile() ||
          current.dev !== original.dev ||
          current.ino !== original.ino ||
          current.size !== original.size ||
          (await readSharedFileVersion(path, current)).identity !== owned.identity
        ) {
          throw new ProcessDocumentsError('DOCUMENT_NAME_CONFLICT', 'По этому пути уже находится другой файл.');
        }
        return owned;
      };
      const rollback = async () => {
        if (!owned) return;
        const change = await this.remove(segments, 'file', undefined, owned).catch((error: unknown) => {
          if (error instanceof ProcessDocumentsError && error.code === 'DOCUMENT_ACCESS_CONFLICT') return null;
          throw error;
        });
        await change?.commit();
      };
      try {
        const version = await copy().finally(() => file.close());
        return Object.assign(rollback, { version });
      } catch (error) {
        await rollback();
        throw error;
      }
    });
  }

  async importFile(
    segments: readonly string[],
    source: () => Promise<AsyncIterable<Uint8Array>>,
    size: number,
    canCreate?: CanCreateFolder,
  ) {
    this.validate(segments);
    if (size < 0 || !Number.isSafeInteger(size)) throw unavailable();
    return this.run(async () => {
      const temporary = await mkdtemp(join(tmpdir(), 'crm-smb-'));
      const staged = join(temporary, 'document');
      try {
        const digest = createHash('sha256');
        let length = 0;
        await pipeline(
          await source(),
          async function* (chunks: AsyncIterable<Uint8Array>) {
            for await (const chunk of chunks) {
              length += chunk.byteLength;
              if (length > size) throw unavailable();
              digest.update(chunk);
              yield chunk;
            }
          },
          createWriteStream(staged, { flags: 'wx', mode: 0o600 }),
        );
        if (length !== size) throw unavailable();
        let undo: SharedFileRollback | undefined;
        try {
          undo = await this.store(segments, staged, canCreate);
        } catch (error) {
          if (!(error instanceof ProcessDocumentsError) || error.code !== 'DOCUMENT_NAME_CONFLICT') throw error;
        }
        try {
          const version = undo?.version ?? (await this.fileVersion(segments));
          const existing = await this.open(segments, version);
          const existingHash = createHash('sha256');
          for await (const chunk of existing.content) existingHash.update(chunk);
          if (existing.size !== size || existingHash.digest('hex') !== digest.digest('hex')) {
            throw new ProcessDocumentsError(
              'DOCUMENT_NAME_CONFLICT',
              'Содержимое файла на диске не совпадает с исходным.',
            );
          }
          // A previous attempt can have copied the file before committing the database transaction.
          return undo ?? Object.assign(async () => {}, { version });
        } catch (error) {
          await undo?.();
          throw error;
        }
      } finally {
        await rm(temporary, { recursive: true, force: true });
      }
    });
  }

  async fileVersion(segments: readonly string[]) {
    const { file, version } = await this.openFile(segments);
    await file.close();
    return version;
  }

  async open(segments: readonly string[], expected?: { size: number; modified: number; identity?: string }) {
    const { file, version } = await this.openFile(segments);
    try {
      if (
        expected &&
        (version.size !== expected.size ||
          version.modified !== expected.modified ||
          (expected.identity !== undefined && version.identity !== expected.identity))
      ) {
        throw new ProcessDocumentsError('DOCUMENT_ACCESS_CONFLICT', 'Файл на диске изменился.');
      }
      return { content: file.createReadStream({ end: Math.max(version.size - 1, 0) }), size: version.size };
    } catch (error) {
      await file.close();
      throw error;
    }
  }

  private async openFile(segments: readonly string[]) {
    this.validate(segments);
    return this.run(async () => {
      const directory = await this.directory(segments.slice(0, -1), 'optional');
      if (directory) {
        try {
          const path = join(directory, segments[segments.length - 1]);
          const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
          try {
            return { file, version: await readSharedFileVersion(file, await file.stat({ bigint: true })) };
          } catch (error) {
            await file.close();
            throw error;
          }
        } catch (error) {
          if (errorCode(error) !== 'ENOENT') throw error;
        }
      }
      throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Файл в сетевой папке не найден.');
    });
  }

  async rename(segments: readonly string[], title: string, kind: 'file' | 'folder'): Promise<SharedEntryChange | null> {
    this.validate([...segments.slice(0, -1), title]);
    return this.run(async () => {
      const staged = await this.stageEntry(segments, kind);
      if (!staged) {
        if (kind === 'folder') return null;
        throw new ProcessDocumentsError('DOCUMENT_NOT_FOUND', 'Файл в сетевой папке не найден.');
      }
      const destination = join(staged.parent, title);
      try {
        if (kind === 'file') {
          const undoCopy = await this.store([...segments.slice(0, -1), title], staged.stagedPath);
          return {
            updatedAt: new Date(undoCopy.version.modified),
            rollback: async () => {
              await undoCopy();
              await staged.rollback();
            },
            commit: staged.commit,
          };
        }
        await this.moveFolder(staged.stagedPath, destination);
        return {
          rollback: async () => {
            const current = await lstat(destination, { bigint: true });
            if (!current.isDirectory() || current.ino !== staged.entry.ino || current.dev !== staged.entry.dev) {
              throw unavailable();
            }
            await this.moveFolder(destination, staged.original);
            await staged.commit();
          },
          commit: staged.commit,
        };
      } catch (error) {
        await staged.rollback();
        throw error;
      }
    });
  }

  async folderVersion(segments: readonly string[]): Promise<string | null> {
    return this.run(async () => {
      const directory = await this.directory(segments, 'optional');
      if (!directory) return null;
      const digest = createHash('sha256');
      await this.inspectTree(directory, undefined, digest);
      return digest.digest('hex');
    });
  }

  async remove(
    segments: readonly string[],
    kind: 'file' | 'folder',
    knownPaths?: ReadonlySet<string>,
    expected?: { size: number; modified: number; identity?: string },
    verifyFolder?: (version: string | null) => void,
  ): Promise<SharedEntryChange | null> {
    return this.run(async () => {
      const ownerRoot =
        kind === 'folder' &&
        knownPaths !== undefined &&
        segments.length === 2 &&
        ['Поставки', 'Рейсы'].includes(segments[0]) &&
        /^[1-9]\d*$/.test(segments[1]);
      const staged = await this.stageEntry(segments, kind, expected, ownerRoot);
      if (!staged) {
        verifyFolder?.(null);
        return null;
      }
      if (!knownPaths) return staged;
      try {
        const remaining = new Set(knownPaths);
        const digest = verifyFolder ? createHash('sha256') : undefined;
        await this.inspectTree(staged.stagedPath, remaining, digest);
        if ([...remaining].some((name) => !name.endsWith('/'))) {
          throw new ProcessDocumentsError(
            'DOCUMENT_ACCESS_CONFLICT',
            'В папке отсутствуют документы. Проверьте целостность файлов.',
          );
        }
        if (!digest) return staged;
        const version = digest.digest('hex');
        verifyFolder?.(version);
        return {
          ...staged,
          commit: async () => {
            const current = createHash('sha256');
            await this.inspectTree(staged.stagedPath, undefined, current);
            if (version !== current.digest('hex')) throw changed();
            await staged.commit();
          },
        };
      } catch (error) {
        await staged.rollback();
        throw error;
      }
    });
  }

  private async stageEntry(
    segments: readonly string[],
    kind: 'file' | 'folder',
    expected?: { size: number; modified: number; identity?: string },
    ownerRoot = false,
  ) {
    this.validate(segments);
    // Validate the full owner directory and mount identity before touching its parent.
    const directory = await this.directory(ownerRoot ? segments : segments.slice(0, -1), 'optional');
    if (!directory) return null;
    const parent = ownerRoot ? dirname(directory) : directory;
    const title = segments[segments.length - 1];
    if (!ownerRoot && !(await readdir(parent)).includes(title)) return null;
    const original = join(parent, title);
    const entry = await lstat(original, { bigint: true });
    if (kind === 'file' ? !entry.isFile() : !entry.isDirectory()) throw unavailable();
    const version = kind === 'file' ? await readSharedFileVersion(original, entry) : undefined;
    let checksum = version?.identity.startsWith('sha256:') ? version.identity : undefined;
    if (expected && version) {
      if (
        version.size !== expected.size ||
        version.modified !== expected.modified ||
        (expected.identity !== undefined && expected.identity !== version.identity)
      )
        throw changed();
      // rename changes ctime and can hide an in-place write that preserved the size and mtime.
      checksum ??= await contentIdentity(original, entry);
    }
    const temporary = await mkdtemp(join(parent, '.crm-change-'));
    const temporaryEntry = await lstat(temporary);
    const stagedPath = join(temporary, 'entry');
    try {
      await rename(original, stagedPath);
    } catch (error) {
      await rmdir(temporary);
      throw error;
    }

    let moved: SharedFileVersion | undefined;
    const commit = async () => {
      const current = await lstat(temporary);
      if (!current.isDirectory() || current.dev !== temporaryEntry.dev || current.ino !== temporaryEntry.ino) {
        throw unavailable();
      }
      if (moved) {
        const latest = await readSharedFileVersion(stagedPath, await lstat(stagedPath, { bigint: true }));
        if (latest.identity !== moved.identity || latest.size !== moved.size) throw changed();
      }
      await rm(temporary, { recursive: true, force: true });
    };
    const rollback = async () => {
      if (kind === 'file') {
        const staged = await lstat(stagedPath, { bigint: true });
        if (!staged.isFile()) throw changed();
        moved ??= await readSharedFileVersion(stagedPath, staged);
        await copyFile(stagedPath, original, constants.COPYFILE_EXCL);
        await utimes(original, staged.atime, Number(staged.mtimeNs) / 1e9);
      } else await this.moveFolder(stagedPath, original);
      await commit();
    };
    try {
      const staged = await lstat(stagedPath, { bigint: true });
      moved = kind === 'file' ? await readSharedFileVersion(stagedPath, staged) : undefined;
      // rename changes ctime. Compare the stable fields again on the object actually moved.
      if (
        entry.dev !== staged.dev ||
        entry.ino !== staged.ino ||
        entry.birthtimeNs !== staged.birthtimeNs ||
        (kind === 'file' && (entry.size !== staged.size || entry.mtimeNs !== staged.mtimeNs))
      )
        throw changed();
      if (checksum && moved) {
        const current = moved.identity.startsWith('sha256:')
          ? moved.identity
          : await contentIdentity(stagedPath, staged);
        if (current !== checksum) throw changed();
      }
    } catch (error) {
      await rollback();
      throw error;
    }
    return { parent, original, stagedPath, entry, rollback, commit, recoveryId: basename(temporary) };
  }

  private async moveFolder(source: string, destination: string) {
    const target = await lstat(destination).catch((error: unknown) => {
      if (errorCode(error) === 'ENOENT') return null;
      throw error;
    });
    if (target) {
      throw new ProcessDocumentsError(
        'DOCUMENT_NAME_CONFLICT',
        'В сетевой папке уже есть файл или каталог с таким именем.',
      );
    }
    await rename(source, destination);
  }

  private async inspectTree(directory: string, known: Set<string> | undefined, digest?: Hash, parent = '') {
    const entries = await readdir(directory, { withFileTypes: true });
    if (digest) entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const path = parent + entry.name;
      const expected = entry.isDirectory() ? path + '/' : path;
      if ((!entry.isFile() && !entry.isDirectory()) || (known && !known.delete(expected))) {
        throw new ProcessDocumentsError(
          'DOCUMENT_NAME_CONFLICT',
          'В сетевой папке есть элементы, отсутствующие в CRM.',
        );
      }
      const child = join(directory, entry.name);
      if (entry.isDirectory()) {
        digest?.update(JSON.stringify([expected]));
        await this.inspectTree(child, known, digest, expected);
      } else if (digest) {
        const version = await readSharedFileVersion(child, await lstat(child, { bigint: true }));
        digest.update(JSON.stringify([path, version.size, version.modified, version.identity]));
      }
    }
  }

  private validate(segments: readonly string[]) {
    if (segments.length < 2 || !segments.every(isName)) {
      throw new ProcessDocumentsError('INVALID_DOCUMENT_NAME', 'Укажите имя, допустимое для сетевой папки Windows.');
    }
  }

  private async directory(
    segments: readonly string[],
    mode: CanCreateFolder | 'optional',
    onRollback?: RegisterFolderRollback,
  ): Promise<string | null> {
    this.validate(segments);
    let path = await realpath(this.mount);
    const markerPath = join(path, marker);
    if (!(await lstat(markerPath)).isFile()) throw unavailable();
    if (this.identityFile) {
      const expected = (await readFile(this.identityFile, 'utf8')).trim();
      const markerFile = await open(markerPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = await markerFile.stat();
        if (
          !stat.isFile() ||
          stat.size > 64 ||
          !/^[0-9a-f]{32}$/.test(expected) ||
          (await markerFile.readFile('utf8')).trim() !== expected
        )
          throw unavailable();
      } finally {
        await markerFile.close();
      }
    }
    let creating = false;
    for (const [index, segment] of segments.entries()) {
      const parent = path;
      path = join(parent, segment);
      let stat = await lstat(path).catch((error: unknown) => {
        if (errorCode(error) === 'ENOENT') return null;
        throw error;
      });
      let created = false;
      if (!stat) {
        if (mode === 'optional' || (!creating && !(await mode(index)))) return null;
        creating = true;
        try {
          await mkdir(path);
          created = true;
        } catch (error) {
          if (errorCode(error) !== 'EEXIST') throw error;
        }
        stat = await lstat(path);
      }
      if (!stat.isDirectory() || (await realpath(path)) !== path) throw unavailable();
      if (!(await readdir(parent)).includes(segment)) {
        throw new ProcessDocumentsError('DOCUMENT_NAME_CONFLICT', 'В сетевой папке уже есть каталог с таким именем.');
      }
      if (created && onRollback && index === segments.length - 1) {
        const original = stat;
        onRollback(() => this.rollbackFolderCreation(segments, original));
      }
    }
    return path;
  }

  private rollbackFolderCreation(segments: readonly string[], original: Stats) {
    return this.run(async () => {
      const directory = await this.directory(segments, 'optional');
      if (!directory) return;
      const current = await lstat(directory);
      if (
        current.dev !== original.dev ||
        current.ino !== original.ino ||
        current.birthtimeMs !== original.birthtimeMs
      ) {
        return;
      }
      // rmdir refuses a non-empty directory even if another user writes a file during rollback.
      await rmdir(directory).catch((error: unknown) => {
        if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(errorCode(error) ?? '')) throw error;
      });
    });
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof ProcessDocumentsError) throw error;
      if (errorCode(error) === 'EACCES' || errorCode(error) === 'EPERM') {
        throw new ProcessDocumentsError(
          'DOCUMENT_SHARE_ACCESS_DENIED',
          'Хранилище отказало CRM в доступе. Проверьте права SMB.',
        );
      }
      if (errorCode(error) === 'EEXIST') {
        throw new ProcessDocumentsError('DOCUMENT_NAME_CONFLICT', 'В сетевой папке уже есть файл с таким именем.');
      }
      throw unavailable();
    }
  }
}
