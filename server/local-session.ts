import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { Readable, Writable } from 'node:stream';
import type { HarnessAgentSettings } from '@ai-sdk/harness/agent';

/**
 * 让 AI SDK 的 HarnessAgent 驱动「本机」的 Claude Code，而不是云端沙箱。
 *
 * 官方的 Claude Code 适配器假设 agent 跑在隔离沙箱里，由沙箱代理注入 API 密钥。
 * 本机没有这道边界，所以这里不注入任何东西：把适配器塞进来的占位密钥去掉，
 * 子进程就会使用你自己 `claude` 的登录态（或 ANTHROPIC_API_KEY 环境变量）。
 *
 * 注意：没有隔离。因此 agent.ts 里关掉了全部内置工具，它只能产出文本。
 */

type NetworkSession = Awaited<ReturnType<NonNullable<HarnessAgentSettings['getSandboxSession']>>>;

const PLACEHOLDER_AUTH = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN'];

type SpawnOptions = {
  command: string;
  workingDirectory?: string;
  env?: Record<string, string>;
  abortSignal?: AbortSignal;
};

export function createLocalSession(cwd: string, id = 'local'): NetworkSession {
  const children = new Set<ChildProcess>();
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
      const { child, exited } = start(o);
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
    // 有意留空：见文件头注释。
    addRequestTransformations: async () => {},
    getPortUrl: async () => {
      throw new Error('本机 session 不暴露端口');
    },
    restricted: () => session,
    stop: async () => {
      for (const child of children) child.kill();
    },
    destroy: async () => {
      for (const child of children) child.kill();
    },
  };
  return session as unknown as NetworkSession;
}
