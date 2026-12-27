export type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'installing' | 'building' | 'restarting' | 'error';

export type UpdateState = {
  enabled: boolean;
  repo: string;
  branch: string;
  current: string;
  latest: string;
  hasUpdate: boolean;
  checkedAt: number | null;
  phase: UpdatePhase;
  error?: string;
  canRollback: boolean;
  previous?: string;
};
