import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { Readable, Writable } from 'node:stream';
import type { HarnessAgentSettings } from '@ai-sdk/harness/agent';
import { createRelay, type Rule } from './relay.ts';

/**
 * 让 AI SDK 的 HarnessAgent 驱动「本机」的 agent，而不是云端沙箱。
 *
 * 官方的 Claude Code 适配器假设 agent 跑在隔离沙箱里，由沙箱代理注入 API 密钥。
 * 本机没有这道边界，所以这里不注入任何东西：把适配器塞进来的占位密钥去掉，
 * 子进程就会使用你自己 `claude` 的登录态（或 ANTHROPIC_API_KEY 环境变量）。
 * Codex 不能这样做，它的适配器不让子进程读你的登录，所以由 relay.ts 顶替沙箱的网络代理。
 *
 * 注意：没有隔离。因此 agent.ts 里关掉了全部内置工具，它只能产出文本。
 */

type NetworkSession = Awaited<ReturnType<NonNullable<HarnessAgentSettings['getSandboxSession']>>>;

const PLACEHOLDER_AUTH = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN'];

const kind = (s: { isFile(): boolean; isDirectory(): boolean }) => (s.isFile() ? 'file' : s.isDirectory() ? 'directory' : 'other');
/** 文件不存在时给 otherwise，其他错误照抛。 */
const missing = <T, U>(otherwise: U, job: () => Promise<T>): Promise<T | U> =>
  job().catch(e => {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return otherwise;
    throw e;
  });

type SpawnOptions = {
  command: string;
  workingDirectory?: string;
  env?: Record<string, string>;
  abortSignal?: AbortSignal;
};

export function createLocalSession(cwd: string, id = 'local'): NetworkSession & { stop(): Promise<void> } {
  const children = new Set<ChildProcess>();
  const relay = createRelay();
  const rules: Rule[] = [];
  const abs = (p: string) => (isAbsolute(p) ? p : resolve(cwd, p));

  const start = (o: SpawnOptions) => {
    const overrides = { ...o.env };
    for (const key of PLACEHOLDER_AUTH) delete overrides[key];
    const child = nodeSpawn(o.command, {
      shell: true,
      cwd: o.workingDirectory ? abs(o.workingDirectory) : cwd,
      env: { ...process.env, ...overrides },
      signal: o.abortSignal,
    });
    children.add(child);
    const exited = new Promise<{ exitCode: number }>((ok, fail) => {
      child.once('error', fail);
      child.once('close', code => ok({ exitCode: code ?? 1 }));
    }).finally(() => children.delete(child));
    exited.catch(() => {});
    return { child, exited };
  };

  const readBinaryFile = async ({ path }: { path: string }) => {
    try {
      return new Uint8Array(await readFile(abs(path)));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  };
  const writeBinaryFile = async ({ path, content }: { path: string; content: Uint8Array }) => {
    await mkdir(dirname(abs(path)), { recursive: true });
    await writeFile(abs(path), content);
  };

  const session = {
    id,
    description: `本机目录 ${cwd}`,
    defaultWorkingDirectory: cwd,
    ports: [],
    async run(o: SpawnOptions) {
      const { child, exited } = start(o);
      let stdout = '';
      let stderr = '';
      child.stdout!.setEncoding('utf8').on('data', d => (stdout += d));
      child.stderr!.setEncoding('utf8').on('data', d => (stderr += d));
      child.stdin!.end();
      return { ...(await exited), stdout, stderr };
    },
    async spawn(o: SpawnOptions) {
      const { child, exited } = start({ ...o, command: await relay.rewrite(o.command, rules) });
      return {
        pid: child.pid,
        stdin: Writable.toWeb(child.stdin!),
        stdout: Readable.toWeb(child.stdout!),
        stderr: Readable.toWeb(child.stderr!),
        wait: () => exited,
        kill: async () => void child.kill(),
      };
    },
    readBinaryFile,
    writeBinaryFile,
    readFile: async (o: { path: string }) => {
      const bytes = await readBinaryFile(o);
      return bytes && new Blob([bytes]).stream();
    },
    readTextFile: async (o: { path: string; startLine?: number; endLine?: number }) => {
      const bytes = await readBinaryFile(o);
      if (!bytes) return null;
      const text = Buffer.from(bytes).toString('utf8');
      if (o.startLine == null && o.endLine == null) return text;
      return text.split('\n').slice((o.startLine ?? 1) - 1, o.endLine).join('\n');
    },
    writeFile: async (o: { path: string; content: ReadableStream<Uint8Array> }) =>
      writeBinaryFile({ path: o.path, content: new Uint8Array(await new Response(o.content).arrayBuffer()) }),
    writeTextFile: async (o: { path: string; content: string }) =>
      writeBinaryFile({ path: o.path, content: Buffer.from(o.content) }),
    // OpenCode 开工前要用 stat 确认工作目录在
    stat: ({ path }: { path: string }) => missing(null, async () => {
      const s = await stat(abs(path));
      return { type: kind(s), size: s.size };
    }),
    listDirectory: ({ path }: { path: string }) => missing(null, async () =>
      (await readdir(abs(path), { withFileTypes: true })).map(e => ({ name: e.name, type: e.isSymbolicLink() ? 'symlink' : kind(e) }))),
    deleteFile: ({ path }: { path: string }) => missing(false, async () => {
      await unlink(abs(path));
      return true;
    }),
    addRequestTransformations: async (more: Rule[]) => void rules.push(...more),
    getPortUrl: async () => {
      throw new Error('本机 session 不暴露端口');
    },
    restricted: () => session,
    stop: async () => {
      relay.close();
      for (const child of children) child.kill();
    },
    destroy: async () => {
      relay.close();
      for (const child of children) child.kill();
    },
  };
  return session as unknown as NetworkSession & { stop(): Promise<void> };
}
