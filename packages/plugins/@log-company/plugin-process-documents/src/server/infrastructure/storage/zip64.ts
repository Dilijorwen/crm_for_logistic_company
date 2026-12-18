/**
 * This file is part of the NocoBase (R) project.
 * Copyright (c) 2020-2024 NocoBase Co., Ltd.
 * Authors: NocoBase Team.
 *
 * This project is dual-licensed under AGPL-3.0 and NocoBase Commercial License.
 * For more information, please refer to: https://www.nocobase.com/agreement.
 */

// ZIP APPNOTE 4.3. Local headers precede the stream, so compressed sizes and
// CRCs go in a data descriptor and the central directory at the end.
export interface ZipRecord {
  path: string;
  offset: number;
  size: number;
  compressed: number;
  crc: number;
}

const zip64Version = 45;
const utf8Names = 1 << 11;
const dataDescriptor = 1 << 3;
const zip64Marker = 0xffffffff;
const zip64Extra = 1;
const deflate = 8;
const directoryAttribute = 0x10;

export function dosTimestamp(date: Date) {
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return ((day << 16) | time) >>> 0;
}

// Local and central headers share all fields from "version needed" through
// "extra field length". ZIP64 stores both sizes and the central offset as uint64.
export function zipHeader(entry: ZipRecord, timestamp: number, central: boolean) {
  const folder = entry.path.endsWith('/');
  const nameLength = Buffer.byteLength(entry.path);
  const nameOffset = central ? 46 : 30;
  const extraLength = central ? 28 : 20;
  const extra = nameOffset + nameLength;
  const header = Buffer.alloc(extra + extraLength);
  header.writeUInt32LE(central ? 0x02014b50 : 0x04034b50);
  if (central) {
    header.writeUInt16LE(zip64Version, 4);
    header.writeUInt32LE(folder ? directoryAttribute : 0, 38);
    header.writeUInt32LE(zip64Marker, 42);
    header.writeBigUInt64LE(BigInt(entry.offset), extra + 20);
  }
  const base = central ? 6 : 4;
  header.writeUInt16LE(zip64Version, base);
  header.writeUInt16LE(folder ? utf8Names : utf8Names | dataDescriptor, base + 2);
  header.writeUInt16LE(folder ? 0 : deflate, base + 4);
  header.writeUInt32LE(timestamp, base + 6);
  header.writeUInt32LE(entry.crc, base + 10);
  header.writeUInt32LE(zip64Marker, base + 14);
  header.writeUInt32LE(zip64Marker, base + 18);
  header.writeUInt16LE(nameLength, base + 22);
  header.writeUInt16LE(extraLength, base + 24);
  header.write(entry.path, nameOffset, nameLength, 'utf8');
  header.writeUInt16LE(zip64Extra, extra);
  header.writeUInt16LE(extraLength - 4, extra + 2);
  header.writeBigUInt64LE(BigInt(entry.size), extra + 4);
  header.writeBigUInt64LE(BigInt(entry.compressed), extra + 12);
  return header;
}

export function zipDescriptor(entry: ZipRecord) {
  const descriptor = Buffer.alloc(24);
  descriptor.writeUInt32LE(0x08074b50);
  descriptor.writeUInt32LE(entry.crc, 4);
  descriptor.writeBigUInt64LE(BigInt(entry.compressed), 8);
  descriptor.writeBigUInt64LE(BigInt(entry.size), 16);
  return descriptor;
}

export function zipEnd(count: number, offset: number, length: number) {
  const end = Buffer.alloc(56 + 20 + 22);
  end.writeUInt32LE(0x06064b50);
  end.writeBigUInt64LE(BigInt(44), 4);
  end.writeUInt16LE(zip64Version, 12);
  end.writeUInt16LE(zip64Version, 14);
  end.writeBigUInt64LE(BigInt(count), 24);
  end.writeBigUInt64LE(BigInt(count), 32);
  end.writeBigUInt64LE(BigInt(length), 40);
  end.writeBigUInt64LE(BigInt(offset), 48);
  // ZIP64 locator and legacy end record with ZIP64 sentinels.
  end.writeUInt32LE(0x07064b50, 56);
  end.writeBigUInt64LE(BigInt(offset + length), 64);
  end.writeUInt32LE(1, 72);
  end.writeUInt32LE(0x06054b50, 76);
  end.fill(0xff, 84, 96);
  return end;
}
