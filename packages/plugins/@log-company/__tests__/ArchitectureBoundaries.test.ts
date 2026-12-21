import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { boundaryViolation, frontendBoundary, importCycles, moduleImports, sourceFiles } from './architecture/imports';

const pluginsRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repositoryRoot = path.resolve(pluginsRoot, '../../..');
const configuration = ts.readConfigFile(path.join(repositoryRoot, 'tsconfig.json'), ts.sys.readFile);
const { options } = ts.parseJsonConfigFileContent(configuration.config, ts.sys, repositoryRoot);
const files = fs
  .readdirSync(pluginsRoot)
  .filter((name) => name.startsWith('plugin-'))
  .flatMap((name) => sourceFiles(path.join(pluginsRoot, name, 'src')));
const imports = files.flatMap((file) =>
  moduleImports(fs.readFileSync(file, 'utf8'), file).map(({ dependency, eager }) => ({
    file,
    dependency,
    eager,
    ...resolveImport(file, dependency),
  })),
);

function resolveImport(file: string, dependency: string) {
  // Resolve Log Company package entry points to authoritative source, never installed/dist copies.
  const localPackage = dependency.match(/^@log-company\/(plugin-[^/]+)(?:\/(client|server))?$/);
  if (localPackage) {
    const directory = path.join(pluginsRoot, localPackage[1], 'src', localPackage[2] || 'server');
    const target = ['index.ts', 'index.tsx'].map((name) => path.join(directory, name)).find(fs.existsSync);
    return { target: target || directory, resolved: !!target };
  }
  const resolved = ts.resolveModuleName(dependency, file, options, ts.sys).resolvedModule?.resolvedFileName;
  const target = resolved || (dependency.startsWith('.') ? path.resolve(path.dirname(file), dependency) : dependency);
  return { target, resolved: !!resolved };
}

describe('Log Company architecture', () => {
  it('enforces frontend/backend isolation, FSD public APIs and Onion dependencies', () => {
    const violations = imports.flatMap(({ file, target, dependency }) => {
      const violation = boundaryViolation(file, target, dependency);
      return violation ? [`${path.relative(pluginsRoot, file)} -> ${dependency}: ${violation}`] : [];
    });
    expect(violations).toEqual([]);
  });

  it('keeps eager module dependencies acyclic across plugins', () => {
    const graph = new Map(files.map((file) => [file, new Array<string>()]));
    for (const { file, eager, target } of imports) {
      if (eager && graph.has(target)) graph.get(file)?.push(target);
    }
    const cycles = importCycles(graph).map((cycle) =>
      cycle.map((file) => path.relative(pluginsRoot, file)).join(' -> '),
    );
    expect(cycles).toEqual([]);
  });

  it('keeps frontend implementation inside named FSD layers with public APIs', () => {
    const violations = files
      .filter((file) => /\/src\/client(?:-v2)?\//.test(file))
      .flatMap((file) => {
        const boundary = frontendBoundary(file);
        if (!boundary) return /\/client(?:-v2)?\/index\.tsx?$/.test(file) ? [] : [file];
        return boundary.layer === 'app' || fs.existsSync(path.join(boundary.root, 'index.ts')) ? [] : [boundary.root];
      });
    expect([...new Set(violations)].map((file) => path.relative(pluginsRoot, file))).toEqual([]);
  });

  it('resolves relative code imports and Log Company entry points after file moves', () => {
    const violations = imports
      .filter(
        ({ dependency }) =>
          (dependency.startsWith('.') || dependency.startsWith('@log-company/')) &&
          !/\.(less|css|json|svg|png)$/.test(dependency),
      )
      .filter(({ resolved }) => !resolved)
      .map(({ file, dependency }) => `${path.relative(pluginsRoot, file)} -> ${dependency}`);
    expect(violations).toEqual([]);
  });
});
