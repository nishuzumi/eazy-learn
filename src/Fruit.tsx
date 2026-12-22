import type { FruitState } from './progress.ts';

type Mood = 'happy' | 'wow' | 'sad';

/** 一颗柿子。state 决定成熟度；mood 给它一张脸，就成了吉祥物。 */
export function Fruit({ state, mood, size }: { state: FruitState; mood?: Mood; size: number }) {
  return (
    <svg className={`fruit ${state}`} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path className="skin" d="M32 15c17 0 27 8 27 21S48 59 32 59 5 49 5 36s10-21 27-21Z" />
      {state !== 'skipped' && (
        <>
          <path className="shade" d="M59 36c0 13-11 23-27 23-12 0-21-5-25-13 6 5 13 7 21 7 16 0 27-8 28-24 2 2 3 4 3 7Z" />
          <path className="shine" d="M13 32c1-5 5-8 10-9" />
        </>
      )}
      <path className="calyx" d="M32 19c-5 6-12 6-18 2 5-1 8-4 10-7-4 0-7-1-9-4 6-2 12-1 17 3 5-4 11-5 17-3-2 3-5 4-9 4 2 3 5 6 10 7-6 4-13 4-18-2Z" />
      <path className="stem" d="M32 14V5" />
      {mood && (
        <g className="face">
          <circle cx="23" cy="37" r="2.8" />
          <circle cx="41" cy="37" r="2.8" />
          {mood === 'happy' && <path d="M26 43c3 4 9 4 12 0" />}
          {mood === 'wow' && <path className="open-mouth" d="M26 42h12c0 9-12 9-12 0Z" />}
          {mood === 'sad' && <path d="M27 46c3-3 7-3 10 0" />}
        </g>
      )}
    </svg>
  );
}
