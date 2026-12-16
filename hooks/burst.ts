import type { ClientModule } from 'claude-code'

import type { Tier } from '../types'
import { TICK_MS, frameAt, framesOf } from './icons'

const Burst: ClientModule<{ tier: Tier }, number> = (props, surface) => {
  const { Box, Text } = surface.elements
  if (surface.state === undefined) {
    surface.setState(0)
    surface.every(TICK_MS, () => {
      if (surface.isWindowFocused && !surface.isMotionReduced) {
        surface.setState(((surface.state ?? 0) + 1) % framesOf(props.tier))
      }
    })
  }
  const tick = surface.isMotionReduced ? null : (surface.state ?? 0)
  return Box({
    flexDirection: 'column',
    children: frameAt(props.tier, tick).map(row =>
      Text({
        children: row.map(seg => Text({ color: seg.color, bold: seg.bold, dimColor: seg.dim, children: seg.text })),
      }),
    ),
  })
}

export default Burst
