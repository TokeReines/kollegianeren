import {Signal, computed, effect, signal, untracked} from '@angular/core';

export interface Bump {
  // Who moved: a kitchen between kitchens, a resident inside one.
  id: string;
  n: number;
  at: number;
}

// What moved since the last look at a scoreboard: who went up and by how much, and whether the
// lead changed hands. Shared by the scoreboard screens and the buy page tickers, for kitchens
// (idOf: the kitchen) and for residents inside one (idOf: the resident).
export function liveBoard<R extends {score: number, rank: number}>(rows: Signal<R[]>, key: Signal<string>, idOf: (r: R) => string) {
  const bumps = signal<Bump[]>([]);
  const leadChange = signal<string | null>(null);
  let last = new Map<string, number>();
  let lastKey = '';
  let leader: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  effect(() => {
    const now = rows();
    const k = key();
    untracked(() => {
      // A different battle, or still loading (key ''): start over without popping everything.
      if (!k || k !== lastKey) {
        lastKey = k;
        last = new Map(now.map(r => [idOf(r), r.score]));
        leader = now[0]?.score ? idOf(now[0]) : null;
        return;
      }
      const fresh = now.filter(r => r.score > (last.get(idOf(r)) ?? 0))
        .map(r => ({id: idOf(r), n: r.score - (last.get(idOf(r)) ?? 0), at: Date.now()}));
      if (fresh.length) {
        bumps.update(b => [...b, ...fresh].slice(-6));
        setTimeout(() => bumps.update(b => b.filter(x => Date.now() - x.at < 4000)), 4200);
      }
      const top = now[0]?.score ? idOf(now[0]) : null;
      if (top && leader && top !== leader && now[0].rank === 1 && (now[1]?.score ?? -1) < now[0].score) {
        leadChange.set(top);
        clearTimeout(timer);
        timer = setTimeout(() => leadChange.set(null), 5000);
      }
      if (top && (now[1]?.score ?? -1) < now[0].score) {
        leader = top;
      }
      last = new Map(now.map(r => [idOf(r), r.score]));
    });
  });

  const bumped = computed(() => new Set(bumps().map(b => b.id)));
  return {bumps, bumped, leadChange};
}

// "2:14:05", or "3d 2:14:05": what is left on a scoreboard's clock.
export function clockText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, '0');
  const days = Math.floor(s / 86400);
  return `${days ? days + 'd ' : ''}${Math.floor(s / 3600) % 24}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}
