import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const deploy = fileURLToPath(new URL('../', import.meta.url));
const directories: string[] = [];

function tempDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'log-company-deploy-test-'));
  directories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('VM deployment', () => {
  it.each([
    ['21.0.0', 1],
    ['22.0.0', 0],
  ])('checks Node.js %s without throwing', (version, exitCode) => {
    const script = readFileSync(join(deploy, 'bootstrap-ubuntu.sh'), 'utf8');
    const versionCheck = script.match(/node -e '([^']+)'/)?.[1];
    if (!versionCheck) throw new Error('Node.js version check is missing');

    const probe = `Object.defineProperty(process.versions, 'node', { value: process.argv[1] }); ${versionCheck}`;
    const result = spawnSync(process.execPath, ['-e', probe, version], { encoding: 'utf8' });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(exitCode);
  });

  it('builds every Log Company plugin and deploys Cargo last', () => {
    const script = readFileSync(join(deploy, 'deploy.sh'), 'utf8');
    const plugins = script.match(/^plugins=\(\n([\s\S]*?)^\)/m)?.[1];
    const listed = plugins?.match(/@log-company\/plugin-[\w-]+/g) ?? [];
    const workspace = join(deploy, '../packages/plugins/@log-company');
    const available = readdirSync(workspace).filter((entry) => entry.startsWith('plugin-'));
    expect(listed.at(-1)).toBe('@log-company/plugin-cargo');
    expect(listed.toSorted()).toEqual(available.map((entry) => `@log-company/${entry}`).sort());
  });

  it('updates chats before enabling a new organization plugin on a mixed deployment', () => {
    const script = readFileSync(join(deploy, 'deploy.sh'), 'utf8');
    const plugins = script.match(/^plugins=\([\s\S]*?^\)/m)?.[0];
    const stages = script.match(/^deploy_plugins .*$/gm);
    if (!plugins || !stages) throw new Error('Missing plugin deployment stages');
    const plan = execFileSync('bash', ['-ec', [plugins, 'deploy_plugins() { echo "$*"; }', ...stages].join('\n')], {
      encoding: 'utf8',
    })
      .trim()
      .split('\n')
      .map((line) => line.split(' '));
    const stage = (plugin: string) => plan.findIndex((group) => group.includes('@log-company/plugin-' + plugin));
    expect(stage('chats')).toBeGreaterThanOrEqual(0);
    expect(stage('chats')).toBeLessThan(stage('organization-structure'));
    expect(plan.at(-1)).toEqual(['@log-company/plugin-cargo']);
    expect(plan.flat()).toEqual(plugins.match(/@(?:nocobase|log-company)\/plugin-[\w-]+/g));
  });

  it('rejects a runtime archive that tries to write outside storage', () => {
    const directory = tempDirectory();
    execFileSync('python3', [
      '-c',
      `import io, sys, tarfile
with tarfile.open(sys.argv[1], 'w:gz') as archive:
    member = tarfile.TarInfo('storage/../../escaped')
    member.size = 1
    archive.addfile(member, io.BytesIO(b'x'))`,
      join(directory, 'storage.tar.gz'),
    ]);
    writeFileSync(join(directory, 'database.dump'), 'PGDMP');
    writeFileSync(join(directory, 'runtime.json'), '{}');
    execFileSync('tar', ['-cf', 'backup.tar', 'storage.tar.gz', 'database.dump', 'runtime.json'], {
      cwd: directory,
      env: { ...process.env, COPYFILE_DISABLE: '1' },
    });
    const restored = tempDirectory();
    const result = spawnSync('python3', [join(deploy, 'transfer_archive.py'), 'unpack', 'backup.tar', restored], {
      cwd: directory,
      encoding: 'utf8',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Недопустимый путь');
  });
});
