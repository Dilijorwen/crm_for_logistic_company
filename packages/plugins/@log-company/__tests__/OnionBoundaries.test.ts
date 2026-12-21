import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { importsOf, sourceFiles } from './architecture/imports';

const pluginsRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function dependencies(file: string) {
  return importsOf(fs.readFileSync(file, 'utf8'), file);
}

function layerFiles(layer: string): string[] {
  return fs
    .readdirSync(pluginsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('plugin-'))
    .map((entry) => path.join(pluginsRoot, entry.name, 'src', 'server', layer))
    .filter((directory) => fs.existsSync(directory))
    .flatMap(sourceFiles);
}

function relativeToPlugins(file: string): string {
  return path.relative(pluginsRoot, file);
}

describe('Onion architecture boundaries', () => {
  it('keeps domain code independent from frameworks and outer layers', () => {
    const violations = layerFiles('domain').flatMap((file) =>
      dependencies(file)
        .filter(
          (dependency) =>
            !dependency.startsWith('.') ||
            /(?:^|\/)(application|infrastructure|interfaces|composition)(?:\/|$)/.test(dependency),
        )
        .map((dependency) => `${relativeToPlugins(file)} -> ${dependency}`),
    );

    expect(violations).toEqual([]);
  });

  it('keeps application code independent from frameworks and adapters', () => {
    const violations = layerFiles('application').flatMap((file) =>
      dependencies(file)
        .filter(
          (dependency) =>
            dependency.startsWith('@nocobase/') ||
            /(?:^|\/)(infrastructure|interfaces|composition)(?:\/|$)/.test(dependency),
        )
        .map((dependency) => `${relativeToPlugins(file)} -> ${dependency}`),
    );

    expect(violations).toEqual([]);
  });

  it('prevents adapters from depending on delivery and composition layers', () => {
    const violations = layerFiles('infrastructure').flatMap((file) =>
      dependencies(file)
        .filter((dependency) => /(?:^|\/)(interfaces|composition)(?:\/|$)/.test(dependency))
        .map((dependency) => `${relativeToPlugins(file)} -> ${dependency}`),
    );

    expect(violations).toEqual([]);
  });
});
