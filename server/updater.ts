import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, readFileSync, realpathSync } from 'node:fs';
import { appendFile, mkdir, readdir, readFile, rename, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { UpdatePhase, UpdateState } from '../shared/update.ts';

const execFileAsync = promisify(execFile);
const SHA_RE = /^[0-9a-f]{40}$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const BRANCH_RE = /^[A-Za-z0-9_./-]+$/;
const CHECK_INTERVAL_MS = 30 * 60_000;

export type UpdaterOptions = {
  root?: string;
  repo?: string;
  branch?: string;
  cwd?: string;
  restartDelayMs?: number;
  onRestart?: () => void;
  fetchRef?: (repo: string, branch: string) => Promise<string>;
  downloadArchive?: (repo: string, sha: string, destFile: string) => Promise<void>;
  extractArchive?: (tgzFile: string, destDir: string) => Promise<void>;
  installAndBuild?: (stageDir: string, curDir: string | null, root: string, onPhase: (p: 'installing' | 'building') => void) => Promise<void>;
};

async function sha256File(path: string): Promise<string> {
  return createHash('sha256').update(await readFile(path)).digest('hex');
}

async function atomicSymlink(linkPath: string, target: string): Promise<void> {
  const tmp = `${linkPath}.new-${process.pid}-${Date.now().toString(36)}`;
  await rm(tmp, { force: true }).catch(() => {});
  await symlink(target, tmp);
  await rename(tmp, linkPath);
}

async function defaultFetchRef(repo: string, branch: string): Promise<string> {
  const res = await fetch(`https://github.com/${repo}.git/info/refs?service=git-upload-pack`, {
    headers: { 'user-agent': 'eazy-learn-updater/1.0' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const raw = await res.text();
  const esc = branch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`([0-9a-f]{40}) refs/heads/${esc}(?:\x00|\n)`).exec(raw);
  if (!m) throw new Error(`Branch ${branch} not found`);
  return m[1];
}

async function defaultDownloadArchive(repo: string, sha: string, destFile: string): Promise<void> {
  const res = await fetch(`https://github.com/${repo}/archive/${sha}.tar.gz`, {
    headers: { 'user-agent': 'eazy-learn-updater/1.0' },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status})`);
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(destFile));
}

async function defaultExtractArchive(tgzFile: string, destDir: string): Promise<void> {
  await mkdir(destDir, { recursive: true });
  await execFileAsync('tar', ['-xzf', tgzFile, '--strip-components=1', '-C', destDir], { maxBuffer: 8 * 1024 * 1024 });
}

async function defaultInstallAndBuild(stageDir: string, curDir: string | null, root: string, onPhase: (p: 'installing' | 'building') => void): Promise<void> {
  const buildEnv: NodeJS.ProcessEnv = { ...process.env, npm_config_cache: join(root, 'npm-cache') };
  delete buildEnv.NODE_ENV;
  const npmBin = join(resolve(process.execPath, '..'), 'npm');
  const npm = existsSync(npmBin) ? npmBin : 'npm';

  onPhase('installing');
  let reused = false;
  if (curDir && existsSync(join(curDir, 'node_modules')) && existsSync(join(curDir, 'package-lock.json')) && existsSync(join(stageDir, 'package-lock.json'))) {
    const [a, b] = await Promise.all([sha256File(join(curDir, 'package-lock.json')), sha256File(join(stageDir, 'package-lock.json'))]);
    if (a === b) {
      try {
        await execFileAsync('cp', ['-al', join(curDir, 'node_modules'), join(stageDir, 'node_modules')], { maxBuffer: 8 * 1024 * 1024 });
        reused = true;
      } catch {
        await rm(join(stageDir, 'node_modules'), { recursive: true, force: true }).catch(() => {});
      }
    }
  }
  if (!reused) {
    await execFileAsync(npm, ['ci', '--include=dev', '--no-audit', '--no-fund'], {
      cwd: stageDir, env: buildEnv, timeout: 10 * 60_000, maxBuffer: 16 * 1024 * 1024,
    });
  }

  onPhase('building');
  await execFileAsync(npm, ['run', 'build'], {
    cwd: stageDir, env: buildEnv, timeout: 5 * 60_000, maxBuffer: 16 * 1024 * 1024,
  });
  if (!existsSync(join(stageDir, 'dist', 'index.html')) || !existsSync(join(stageDir, 'server', 'index.ts'))) {
    throw new Error('Build output incomplete');
  }
}

export function createUpdater(opts: UpdaterOptions = {}) {
  const rawRoot = (opts.root ?? process.env.UPDATE_ROOT ?? '').trim();
  const repo = (opts.repo ?? process.env.UPDATE_REPO ?? 'nishuzumi/eazy-learn').trim();
  const branch = (opts.branch ?? process.env.UPDATE_BRANCH ?? 'main').trim();
  const enabled = !!rawRoot && REPO_RE.test(repo) && BRANCH_RE.test(branch);
  const root = enabled ? resolve(rawRoot) : '';
  const releases = enabled ? join(root, 'releases') : '';
  const currentLink = enabled ? join(releases, 'current') : '';
  const previousLink = enabled ? join(releases, 'previous') : '';
  const pendingFile = enabled ? join(root, 'tmp', 'pending-update.json') : '';
  const logFile = enabled ? join(root, 'logs', 'update.log') : '';
  const cwd = resolve(opts.cwd ?? process.cwd());
  const restartDelayMs = opts.restartDelayMs ?? 900;
  const fetchRef = opts.fetchRef ?? defaultFetchRef;
  const downloadArchive = opts.downloadArchive ?? defaultDownloadArchive;
  const extractArchive = opts.extractArchive ?? defaultExtractArchive;
  const installAndBuild = opts.installAndBuild ?? defaultInstallAndBuild;

  let latest = '';
  let checkedAt: number | null = null;
  let phase: UpdatePhase = 'idle';
  let error: string | undefined;
  let checkJob: Promise<UpdateState> | null = null;
  let started = false;

  const readCommit = (dir: string): string => {
    try {
      const s = readFileSync(join(dir, '.commit'), 'utf8').trim();
      return SHA_RE.test(s) ? s : '';
    } catch {
      return '';
    }
  };

  const resolveLink = (p: string): string | null => {
    if (!enabled || !existsSync(p)) return null;
    try { return realpathSync(p); } catch { return null; }
  };

  const currentDir = () => (existsSync(join(cwd, '.commit')) ? cwd : resolveLink(currentLink));
  const currentCommit = () => {
    const dir = currentDir();
    return dir ? readCommit(dir) : '';
  };

  const previousInfo = () => {
    const cur = currentDir();
    const prev = resolveLink(previousLink);
    if (!prev || prev === cur || !existsSync(join(prev, 'server', 'index.ts'))) return { canRollback: false, previous: undefined };
    return { canRollback: true, previous: readCommit(prev) || basename(prev) };
  };

  const note = async (msg: string) => {
    if (!enabled) return;
    const line = `[${new Date().toISOString()}] ${msg}\n`;
    await mkdir(join(root, 'logs'), { recursive: true }).catch(() => {});
    await appendFile(logFile, line).catch(() => {});
  };

  const state = (): UpdateState => {
    const current = enabled ? currentCommit() : '';
    const prev = enabled ? previousInfo() : { canRollback: false, previous: undefined };
    return {
      enabled,
      repo,
      branch,
      current,
      latest,
      hasUpdate: enabled && !!latest && !!current && latest !== current,
      checkedAt,
      phase,
      ...(error && { error }),
      canRollback: prev.canRollback,
      ...(prev.previous && { previous: prev.previous }),
    };
  };

  const busy = () => phase !== 'idle' && phase !== 'error';

  async function pruneReleases() {
    if (!enabled || !existsSync(releases)) return;
    const keep = new Set<string>();
    for (const p of [resolveLink(currentLink), resolveLink(previousLink), currentDir()]) if (p) keep.add(p);
    const entries = await readdir(releases, { withFileTypes: true });
    const dirs: { path: string; mtime: number }[] = [];
    for (const e of entries) {
      if (!e.isDirectory() || e.name.includes('.staging-')) continue;
      const full = join(releases, e.name);
      const st = await stat(full).catch(() => null);
      if (st) dirs.push({ path: full, mtime: st.mtimeMs });
    }
    dirs.sort((a, b) => b.mtime - a.mtime);
    for (const d of dirs.slice(0, 3)) keep.add(d.path);
    for (const d of dirs.slice(3)) {
      if (!keep.has(d.path)) await rm(d.path, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function check(): Promise<UpdateState> {
    if (!enabled) return state();
    if (busy()) return checkJob ?? state();
    phase = 'checking';
    error = undefined;
    const job = (async () => {
      try {
        const sha = await fetchRef(repo, branch);
        if (!SHA_RE.test(sha)) throw new Error('Invalid commit SHA');
        latest = sha;
        checkedAt = Date.now();
        phase = 'idle';
      } catch (e) {
        phase = 'error';
        error = e instanceof Error ? e.message : String(e);
      } finally {
        checkJob = null;
      }
      return state();
    })();
    checkJob = job;
    return job;
  }

  function triggerRestart() {
    phase = 'restarting';
    setTimeout(() => {
      if (opts.onRestart) opts.onRestart();
      else process.exit(0);
    }, restartDelayMs).unref();
  }

  async function runApply(): Promise<void> {
    let stage = '';
    let tgz = '';
    try {
      const curSha = currentCommit();
      if (!latest || latest === curSha) {
        phase = 'checking';
        const sha = await fetchRef(repo, branch);
        if (!SHA_RE.test(sha)) throw new Error('Invalid commit SHA');
        latest = sha;
        checkedAt = Date.now();
        if (latest === curSha) {
          phase = 'idle';
          return;
        }
      }
      const targetSha = latest;
      const short = targetSha.slice(0, 7);
      const curDir = currentDir();
      const curName = curDir ? basename(curDir) : '';

      await mkdir(releases, { recursive: true });
      await mkdir(join(root, 'tmp'), { recursive: true });
      stage = join(releases, `${short}.staging-${process.pid}-${Date.now().toString(36)}`);
      tgz = join(root, 'tmp', `src-${short}-${process.pid}.tar.gz`);

      phase = 'downloading';
      await note(`ui-update: ${curSha.slice(0, 7) || 'none'} -> ${short} (downloading)`);
      await downloadArchive(repo, targetSha, tgz);
      await extractArchive(tgz, stage);

      await installAndBuild(stage, curDir, root, p => { phase = p; });

      await writeFile(join(stage, '.commit'), `${targetSha}\n`);
      await writeFile(join(stage, '.built_at'), `${new Date().toISOString()}\n`);

      const dirName = short === curName ? `${short}-${Date.now().toString(36)}` : short;
      const relDir = join(releases, dirName);
      if (existsSync(relDir)) await rm(relDir, { recursive: true, force: true });
      await rename(stage, relDir);
      stage = '';

      if (curName && curName !== dirName) {
        await atomicSymlink(previousLink, curName);
        await writeFile(pendingFile, JSON.stringify({ from: curName, to: dirName, tries: 0 }) + '\n');
      }
      await atomicSymlink(currentLink, dirName);
      await pruneReleases();
      await note(`ui-update: switched to ${dirName}, restarting`);
      triggerRestart();
    } catch (e) {
      phase = 'error';
      error = e instanceof Error ? e.message : String(e);
      await note(`ui-update error: ${error}`);
    } finally {
      if (stage) await rm(stage, { recursive: true, force: true }).catch(() => {});
      if (tgz) await unlink(tgz).catch(() => {});
    }
  }

  function apply(): { started: boolean; state: UpdateState } {
    if (!enabled || busy()) return { started: false, state: state() };
    error = undefined;
    phase = latest && latest !== currentCommit() ? 'downloading' : 'checking';
    void runApply();
    return { started: true, state: state() };
  }

  async function rollback(): Promise<{ started: boolean; state: UpdateState }> {
    if (!enabled || busy()) return { started: false, state: state() };
    const curDir = currentDir();
    const prevDir = resolveLink(previousLink);
    if (!prevDir || prevDir === curDir || !existsSync(join(prevDir, 'server', 'index.ts'))) {
      return { started: false, state: state() };
    }
    error = undefined;
    const prevName = basename(prevDir);
    const curName = curDir ? basename(curDir) : '';
    try {
      await unlink(pendingFile).catch(() => {});
      await atomicSymlink(currentLink, prevName);
      if (curName && curName !== prevName) await atomicSymlink(previousLink, curName);
      await note(`ui-rollback: switched to ${prevName}, restarting`);
      triggerRestart();
      return { started: true, state: state() };
    } catch (e) {
      phase = 'error';
      error = e instanceof Error ? e.message : String(e);
      return { started: false, state: state() };
    }
  }

  function markHealthy() {
    if (!enabled || !pendingFile) return;
    void unlink(pendingFile).catch(() => {});
  }

  function startAutoCheck() {
    if (!enabled || started) return;
    started = true;
    setTimeout(() => { void check(); }, 10_000).unref();
    setInterval(() => { if (!busy()) void check(); }, CHECK_INTERVAL_MS).unref();
  }

  function summary() {
    if (!enabled) return {};
    const s = state();
    return { canUpdate: true, updateAvailable: s.hasUpdate };
  }

  return { state, summary, check, apply, rollback, markHealthy, startAutoCheck };
}
