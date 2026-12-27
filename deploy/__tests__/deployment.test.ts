import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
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

describe('plugin deployment', () => {
  const script = readFileSync(join(deploy, 'deploy.sh'), 'utf8');

  it.each([false, true])('checks the live API even if Docker still reports healthy (timeout: %s)', (timeout) => {
    const wait = script.slice(script.indexOf('wait_for_app() {'), script.indexOf('wait_for_webdav() {'));
    const result = spawnSync(
      'bash',
      [
        '-euc',
        `
      compose=(run_compose)
      fail() { echo "$*" >&2; exit 1; }
      docker() { echo healthy; }
      sleep() { SECONDS=$((SECONDS + $1)); }
      checks=0
      run_compose() {
        case "$1" in
          ps) echo container-id ;;
          exec)
            [[ "$*" == *"app wget "*"http://127.0.0.1/api/app:getInfo" ]] || exit 2
            checks=$((checks + 1))
            echo probe
            [[ "$TIMEOUT" == false && "$checks" -ge 3 ]] ;;
          logs) : ;;
          *) exit 2 ;;
        esac
      }
      ${wait}
      wait_for_app
    `,
      ],
      { encoding: 'utf8', env: { ...process.env, TIMEOUT: String(timeout) }, timeout: 5000 },
    );
    expect(result.status).toBe(timeout ? 1 : 0);
    const probes = result.stdout.match(/probe/g) || [];
    if (timeout) {
      expect(probes.length).toBeGreaterThan(3);
      expect(probes.length).toBeLessThanOrEqual(180);
      expect(result.stderr).toContain('360 seconds');
    } else {
      expect(probes).toHaveLength(3);
    }
  });

  function run(initial: string, fault = '', builtin = '') {
    const root = tempDirectory();
    const plugin = '@log-company/plugin-test';
    const file = (path: string, contents: string) => {
      mkdirSync(join(root, path, '..'), { recursive: true });
      writeFileSync(join(root, path), contents);
    };
    const expected = JSON.stringify({ name: plugin, version: '2.1.0' });
    file(`packages/plugins/${plugin}/package.json`, expected);
    file(`storage/plugins/${plugin}/package.json`, JSON.stringify({ name: plugin, version: '2.0.0' }));
    file(`storage/tar/${plugin}-2.1.0.tgz`, '');
    file('registry', initial);
    const functions = script.slice(script.indexOf('deploy_plugins() {'), script.indexOf('\nrequire_command docker'));
    return spawnSync(
      'bash',
      [
        '-euc',
        `
      project_root="$PWD"
      compose=(run_compose)
      wait_for_app() { :; }
      fail() { echo "$*" >&2; exit 1; }
      run_compose() {
        if [[ $3 == postgres ]]; then
          [[ "$FAULT" != db ]] || return 7
          cat registry
          return
        fi
        if [[ "$6" == upgrade ]]; then
          echo "$6 $7"
          [[ "$FAULT" != upgrade-error ]] || return 8
          if [[ "$FAULT" == pending ]]; then echo active:2.1.0 > registry; fi
          return 0
        fi
        echo "$7"
        case "$7" in
          add|update)
            if [[ "$FAULT" != disk ]]; then
              cp "packages/plugins/$PLUGIN/package.json" "storage/plugins/$PLUGIN/package.json"
            fi ;;
        esac
        if [[ "$7" = enable || "$7" = update ]] && [[ "$FAULT" != silent && "$FAULT" != pending && "$FAULT" != upgrade-error ]]; then
          echo active:2.1.0 > registry
        fi
      }
      ${functions}
      if [[ -n "$BUILTIN" ]]; then
        verify_builtin_plugins "$BUILTIN"
      else
        deploy_plugins "$PLUGIN"
      fi
    `,
      ],
      { cwd: root, encoding: 'utf8', env: { ...process.env, PLUGIN: plugin, FAULT: fault, BUILTIN: builtin } },
    );
  }

  it.each(['@nocobase/plugin-departments', '@nocobase/plugin-api-keys'])(
    'checks the enabled state of %s without requiring a storage archive',
    (plugin) => {
      expect(run('active:2.0.60', '', plugin).status).toBe(0);
      for (const state of ['', 'inactive', 'incomplete']) {
        const result = run(state, '', plugin);
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain(plugin);
      }
    },
  );
  it.each(['', 'inactive'])('reinstalls and enables an unregistered or inactive package (%s)', (state) => {
    const result = run(state);
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split('\n')).toEqual(['add', 'enable']);
  });

  it('updates a registered package and checks all packages again after restarting', () => {
    const result = run('active:2.0.0');
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe('update');
    const restart = script.lastIndexOf('"${compose[@]}" restart app');
    expect(script.slice(restart)).toMatch(/wait_for_app\s+verify_plugins "\$\{plugins\[@\]\}"/);
  });

  it('applies pending migrations once when the archive changed but the registry still has the old version', () => {
    const result = run('active:2.0.0', 'pending');
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split('\n')).toEqual([
      'update',
      expect.stringContaining('@log-company/plugin-test (2.0.0 → 2.1.0)'),
      'upgrade --skip-code-update',
    ]);
  });

  it('propagates migration failure without claiming that the new package is ready', () => {
    const result = run('active:2.0.0', 'upgrade-error');
    expect(result.status).toBe(8);
  });

  it.each([
    ['', 'silent'],
    ['active:2.0.0', 'silent'],
    ['active:2.0.0', 'disk'],
    ['active:2.0.0', 'db'],
  ])('stops on an incomplete deployment (%s, %s) even if the package manager returns zero', (state, fault) => {
    const result = run(state, fault);
    expect(result.status).not.toBe(0);
    if (fault === 'db') expect(result.stdout).toBe('');
    else expect(result.stderr).toContain('@log-company/plugin-test');
    if (fault === 'disk' || !state) expect(result.stdout).not.toContain('upgrade');
  });
});

describe('WebDAV check', () => {
  function fixture() {
    const home = tempDirectory();
    const file = join(home, '.config/log-company/files.env');
    const calls = join(home, 'calls');
    writeFileSync(
      join(home, 'curl'),
      `#!/bin/bash
set -eu
printf '%s\\n' "$*" >> "$HOME/calls"
test "$1" = -q
test "$(cat)" = 'user = "crm:test.example.signature"' || exit 22
printf '<D:multistatus xmlns:D="DAV:">'
for path in / "$FOLDER"; do
  test -n "$path" || continue
  printf '<D:response><D:href>%s</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop>' "$path"
  printf '<D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>'
done
printf '</D:multistatus>\\n%s' "$STATUS"
`,
      { mode: 0o700 },
    );
    function run(input = '', args: string[] = [], status = 207, folder = '/ООО%20Море/') {
      const result = spawnSync('bash', ['-x', join(deploy, 'check-webdav.sh'), ...args], {
        env: { HOME: home, PATH: home + ':' + process.env.PATH, STATUS: String(status), FOLDER: folder },
        input,
        encoding: 'utf8',
      });
      expect(result.stdout + result.stderr).not.toContain('test.example.signature');
      return result;
    }
    return { file, calls, run };
  }

  it('saves a verified key privately and reuses it without passing it in curl arguments', () => {
    const { file, calls, run } = fixture();
    expect(run('test.example.signature\n').status).toBe(0);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(run().stdout).toContain('HTTP 207');
    const requests = readFileSync(calls, 'utf8').trim().split('\n');
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(request).not.toContain('test.example.signature');
      expect(request).toContain('--cacert /etc/log-company/webdav/localhost.crt');
      expect(request).toContain('--resolve localhost:8443:127.0.0.1');
      expect(request).toContain('PROPFIND');
      expect(request).toContain('Depth: 1');
      expect(request).toContain('https://localhost:8443/');
    }
    expect(run('', ['--forget-key']).status).toBe(0);
    expect(existsSync(file)).toBe(false);
    expect(readFileSync(calls, 'utf8').trim().split('\n')).toHaveLength(2);
  });

  it('rejects invalid input and preserves the previous key after a failed rotation', () => {
    const { file, calls, run } = fixture();
    expect(run('bad key\n').status).not.toBe(0);
    expect(existsSync(calls)).toBe(false);
    expect(run('test.example.signature\n', [], 401).status).not.toBe(0);
    expect(existsSync(file)).toBe(false);
    expect(run('test.example.signature\n').status).toBe(0);
    writeFileSync(file, 'CRM_FILES_API_KEY=previous.test.signature\n');
    expect(run('test.example.signature\n', ['--set-key'], 403).status).not.toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('CRM_FILES_API_KEY=previous.test.signature\n');
  });

  it('accepts a legacy listing during the pre-upgrade check', () => {
    const { run } = fixture();
    expect(run('test.example.signature\n', [], 207, '/Компании/').status).toBe(0);
  });

  it('does not save a key when PROPFIND returns only the root folder', () => {
    const { file, run } = fixture();
    expect(run('test.example.signature\n', [], 207, '').status).not.toBe(0);
    expect(existsSync(file)).toBe(false);
  });

  it('refuses a shared or malformed key file without executing it', () => {
    const { file, calls, run } = fixture();
    expect(run('test.example.signature\n').status).toBe(0);
    chmodSync(file, 0o644);
    expect(run().status).not.toBe(0);
    chmodSync(file, 0o600);
    writeFileSync(file, 'CRM_FILES_API_KEY=test.example.signature\necho unsafe >> "$HOME/calls"\n');
    expect(run().status).not.toBe(0);
    expect(run('', ['--forget-key']).status).not.toBe(0);
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(calls, 'utf8').trim().split('\n')).toHaveLength(1);
  });
});

describe('WebDAV readiness after Caddy starts', () => {
  function probe(replies: string[], smb = true) {
    const directory = tempDirectory();
    const script = readFileSync(join(deploy, 'deploy.sh'), 'utf8');
    const functions = script.match(/^(?:fail|wait_for_webdav)\(\) \{\n[\s\S]*?^\}/gm) ?? [];
    const check = script.slice(
      script.lastIndexOf('if [[ ${smb_enabled} == true ]]; then'),
      script.lastIndexOf('"${compose[@]}" ps'),
    );
    const result = spawnSync(
      'bash',
      [
        '-euc',
        `set -o pipefail
${functions.join('\n')}
smb_enabled=${smb}
SECONDS=0
sleep() { SECONDS=$((SECONDS + $1)); }
curl() {
  echo "$*" >> calls
  read -r reply || return 35
  case "$reply" in
    curl-*) return "\${reply#curl-}" ;;
    dav) printf 'HTTP/2 200\\r\\ndav: 1\\r\\n\\r\\n200' ;;
    *) printf 'HTTP/2 %s\\r\\n\\r\\n%s' "$reply" "$reply" ;;
  esac
}
${check}`,
      ],
      { cwd: directory, input: replies.join('\n') + '\n', encoding: 'utf8', timeout: 5000 },
    );
    const log = join(directory, 'calls');
    const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
    return { ...result, calls };
  }

  it('retries a TLS handshake failure and a temporary upstream error, keeping certificate checks', () => {
    const result = probe(['curl-35', 'dav', '503', '401']);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.calls.map((call) => call.match(/-X (\w+)/)?.[1])).toEqual([
      'OPTIONS',
      'OPTIONS',
      'PROPFIND',
      'PROPFIND',
    ]);
    for (const call of result.calls) {
      expect(call).toContain('--cacert /etc/log-company/webdav/localhost.crt');
      expect(call).toContain('--resolve localhost:8443:127.0.0.1');
      expect(call).not.toMatch(/--insecure|\s-k\b/);
    }
    expect(result.calls[3]).toContain('Depth: 0');
  });

  it.each([
    { method: 'OPTIONS', replies: ['curl-35'] },
    { method: 'PROPFIND', replies: [...Array<string>(30).fill('curl-7'), 'dav', 'curl-35'] },
  ])('shares the time limit across both probes when $method times out', ({ method, replies }) => {
    const result = probe(replies);
    expect(result.status).toBe(1);
    expect(result.calls.length).toBeGreaterThan(50);
    expect(result.calls.length).toBeLessThanOrEqual(61);
    expect(result.calls.at(-1)).toMatch(/--max-time [1-9]\b/);
    expect(result.stderr).toContain(`${method} — curl 35`);
  });

  it.each([['curl-60'], ['200'], ['dav', '207']])(
    'rejects invalid TLS, missing DAV or anonymous access (%s)',
    (...replies) => {
      const result = probe(replies);
      expect(result.status).toBe(1);
      expect(result.calls).toHaveLength(replies.length);
    },
  );

  it('skips WebDAV when SMB is disabled', () => {
    const result = probe([], false);
    expect(result.status).toBe(0);
    expect(result.calls).toHaveLength(0);
  });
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

  it('updates dependencies before enabling their consumers on a mixed deployment', () => {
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
    expect(stage('communication-ui')).toBeGreaterThanOrEqual(0);
    expect(stage('communication-ui')).toBeLessThan(stage('chats'));
    expect(stage('file-storage')).toBeLessThan(stage('chats'));
    expect(stage('chats')).toBeLessThan(stage('organization-structure'));
    expect(stage('chats')).toBeLessThan(stage('telegram'));
    expect(stage('telegram')).toBeLessThan(stage('process-discussion'));
    expect(stage('process-governance')).toBeLessThan(stage('process-discussion'));
    expect(stage('process-governance')).toBeLessThan(stage('process-documents'));
    for (const dependency of ['chats', 'process-documents', 'process-discussion']) {
      expect(stage(dependency)).toBeLessThan(stage('communications'));
    }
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
