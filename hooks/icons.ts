import type { Tier } from '../types'

export type Segment = { text: string; color: string; bold: boolean; dim: boolean }

export const TICK_MS = 110

const FRAMES: Record<Tier, string[][]> = {
  local: [
    ['             ', '      ●      ', '             '],
    ['             ', '      •      ', '             '],
  ],
  contained: [
    ['             ', '      ●      ', '             '],
    ['             ', '     (●)     ', '             '],
    ['             ', '    ( ● )    ', '             '],
    ['             ', '   (  ●  )   ', '             '],
  ],
  shared: [
    ['             ', '      ●      ', '             '],
    ['             ', '     (●)     ', '             '],
    ['             ', '    ( ● )    ', '             '],
    ['             ', '   (( ● ))   ', '             '],
    ['             ', '  ( ( ● ) )  ', '             '],
    ['             ', ' (  ( ● )  ) ', '             '],
  ],
  atomic: [
    ['             ', '      ●      ', '             '],
    ['      ·      ', '    ·(●)·    ', '      ·      '],
    ['    \\ | /    ', '   -( ● )-   ', '    / | \\    '],
    ['  ✶ \\ | / ✶  ', ' ─ (( ● )) ─ ', '  ✶ / | \\ ✶  '],
    ['✶  \\  |  /  ✶', '─ ( ( ● ) ) ─', '✶  /  |  \\  ✶'],
    ['·  ✶  ·  ✶  ·', '  ( ( ● ) )  ', '·  ✶  ·  ✶  ·'],
    ['   ·     ·   ', '  ( ( ● ) )  ', '   ·     ·   '],
  ],
}

const REST: Record<Tier, number> = { local: 0, contained: 2, shared: 4, atomic: 4 }

const PLAY: Record<Tier, number[]> = {
  local: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1],
  contained: [0, 1, 2, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
  shared: [0, 1, 2, 3, 4, 5, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
  atomic: [0, 1, 2, 3, 4, 5, 6, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
}

const PALETTE: Record<Tier, { core: string; inner: string; outer: string; ray: string; spark: string }> = {
  local: { core: '#5fd75f', inner: '#5fd75f', outer: '#5fd75f', ray: '#5fd75f', spark: '#5fd75f' },
  contained: { core: '#87ffff', inner: '#00afd7', outer: '#005f87', ray: '#00afd7', spark: '#00afd7' },
  shared: { core: '#ffff87', inner: '#ffd700', outer: '#ff8700', ray: '#ffd700', spark: '#ffd700' },
  atomic: { core: '#ffffaf', inner: '#ff8700', outer: '#ff0000', ray: '#ffaf00', spark: '#ffff5f' },
}

export function framesOf(tier: Tier): number {
  return PLAY[tier].length
}

export function frameAt(tier: Tier, tick: number | null): Segment[][] {
  const index = tick === null ? REST[tier] : (PLAY[tier][tick % PLAY[tier].length] ?? REST[tier])
  const rows = FRAMES[tier][index] ?? FRAMES[tier][REST[tier]] ?? []
  return rows.map(row => paint(tier, row))
}

function paint(tier: Tier, row: string): Segment[] {
  const colors = PALETTE[tier]
  const chars = [...row]
  const center = Math.floor(chars.length / 2)
  const out: Segment[] = []
  chars.forEach((ch, i) => {
    const far = Math.abs(i - center) > 2
    const style =
      ch === '●' || ch === '•'
        ? { color: colors.core, bold: ch === '●', dim: ch === '•' }
        : ch === '(' || ch === ')'
          ? { color: far ? colors.outer : colors.inner, bold: !far, dim: false }
          : ch === '·'
            ? { color: colors.spark, bold: false, dim: true }
            : ch === '✶'
              ? { color: colors.spark, bold: true, dim: false }
              : { color: colors.ray, bold: false, dim: false }
    const last = out[out.length - 1]
    if (last !== undefined && last.color === style.color && last.bold === style.bold && last.dim === style.dim) {
      last.text += ch
    } else {
      out.push({ text: ch, ...style })
    }
  })
  return out
}
