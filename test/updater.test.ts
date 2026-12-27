import assert from 'node:assert/strict';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { createUpdater } from '../server/updater.ts';

const SHA1 = '1111111111111111111111111111111111111111';
const SHA2 = '2222222222222222222222222222222222222222';

async function makeRelease(root: string, sha: string) {
  const dir = join(root, 'releases', sha.slice(0, 7));
  await mkdir(join(dir, 'server'), { recursive: true });
  await mkdir(join(dir, 'dist'), { recursive: true });
  await writeFile(join(dir, 'server', 'index.ts'), '// ok\n');
  await writeFile(join(dir, 'dist', 'index.html'), '<html></html>');
  await writeFile(join(dir, '.commit'), `${sha}\n`);
  return dir;
}

test('自更新：未配置 UPDATE_ROOT 时关闭，不暴露更新入口', async () => {
  const u = createUpdater({ root: '' });
  assert.equal(u.state().enabled, false);
  assert.deepEqual(u.summary(), {});
  assert.equal(u.apply().started, false);
});

test('自更新：检查、原子切换、写入 pending 标记、健康清除、构建失败保护与回退', async () => {
  const root = await mkdtemp(join(tmpdir(), 'shixue-upd-'));
  try {
    const curDir = await makeRelease(root, SHA1);
    await symlink(basename(curDir), join(root, 'releases', 'current'));

    let remote = SHA1;
    let failBuild = false;
    let restarts = 0;
    const seenPhases: string[] = [];

    const u = createUpdater({
      root,
      cwd: curDir,
      restartDelayMs: 20,
      onRestart: () => { restarts++; },
      fetchRef: async () => remote,
      downloadArchive: async (_repo, _sha, dest) => { await writeFile(dest, 'fake-tgz'); },
      extractArchive: async (_tgz, stage) => {
        await mkdir(join(stage, 'server'), { recursive: true });
        await writeFile(join(stage, 'server', 'index.ts'), '// new\n');
      },
      installAndBuild: async (stage, _cur, _r, onPhase) => {
        onPhase('installing');
        seenPhases.push('installing');
        onPhase('building');
        seenPhases.push('building');
        if (failBuild) throw new Error('tsc failed');
        await mkdir(join(stage, 'dist'), { recursive: true });
        await writeFile(join(stage, 'dist', 'index.html'), '<html>new</html>');
      },
    });

    // 1. 已是最新
    const s0 = await u.check();
    assert.equal(s0.enabled, true);
    assert.equal(s0.current, SHA1);
    assert.equal(s0.latest, SHA1);
    assert.equal(s0.hasUpdate, false);
    assert.deepEqual(u.summary(), { canUpdate: true, updateAvailable: false });

    // 2. 发现新版本，但构建失败时保持 current 不变并清理 staging
    remote = SHA2;
    failBuild = true;
    const s1 = await u.check();
    assert.equal(s1.hasUpdate, true);
    assert.deepEqual(u.summary(), { canUpdate: true, updateAvailable: true });
    assert.equal(u.apply().started, true);
    for (let i = 0; i < 40 && u.state().phase !== 'error'; i++) await new Promise(r => setTimeout(r, 15));
    assert.equal(u.state().phase, 'error');
    assert.match(u.state().error ?? '', /tsc failed/);
    assert.equal(basename(realpathSync(join(root, 'releases', 'current'))), SHA1.slice(0, 7));
    assert.equal(restarts, 0);

    // 3. 修复后重新应用：原子切换 current/previous，写入 pending-update.json，并触发重启
    failBuild = false;
    assert.equal(u.apply().started, true);
    for (let i = 0; i < 40 && restarts === 0; i++) await new Promise(r => setTimeout(r, 15));
    assert.equal(restarts, 1);
    assert.equal(u.state().phase, 'restarting');
    assert.equal(basename(realpathSync(join(root, 'releases', 'current'))), SHA2.slice(0, 7));
    assert.equal(basename(realpathSync(join(root, 'releases', 'previous'))), SHA1.slice(0, 7));
    const pendingPath = join(root, 'tmp', 'pending-update.json');
    assert.equal(existsSync(pendingPath), true);
    const pending = JSON.parse(await readFile(pendingPath, 'utf8'));
    assert.deepEqual(pending, { from: SHA1.slice(0, 7), to: SHA2.slice(0, 7), tries: 0 });
    assert.ok(seenPhases.includes('installing') && seenPhases.includes('building'));

    // 4. 新进程启动后 markHealthy 清除 pending 标记，并支持回退
    const u2 = createUpdater({ root, cwd: join(root, 'releases', SHA2.slice(0, 7)), restartDelayMs: 20, onRestart: () => { restarts++; } });
    u2.markHealthy();
    await new Promise(r => setTimeout(r, 30));
    assert.equal(existsSync(pendingPath), false);
    assert.equal(u2.state().canRollback, true);
    assert.equal(u2.state().previous, SHA1);
    assert.equal((await u2.rollback()).started, true);
    for (let i = 0; i < 40 && restarts === 1; i++) await new Promise(r => setTimeout(r, 15));
    assert.equal(restarts, 2);
    assert.equal(basename(realpathSync(join(root, 'releases', 'current'))), SHA1.slice(0, 7));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
