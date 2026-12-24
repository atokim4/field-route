export type Random = { next(): number; int(min: number, max: number): number; chance(p: number): boolean; pick<T>(list: readonly T[]): T; bytes(n: number): Buffer }

/** mulberry32: small, seeded, good enough to make plans with. */
export function seeded(seed: number): Random {
  let a = (seed * 2654435761) >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1))
  return {
    next, int, chance: (p) => next() < p, pick: (list) => list[int(0, list.length - 1)]!,
    bytes: (n) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i += 1) b[i] = int(0, 255); return b },
  }
}
