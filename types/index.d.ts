export type Tier = 'local' | 'contained' | 'shared' | 'atomic'

export type Report = {
  id: string
  file: string
  tier: Tier
  symbols: string[]
  files: string[]
  total: number
  units: string[]
}

declare module 'claude-code' {
  interface PluginState {
    'code-change-blast-radius': { reports: Shaped<Report[]> }
  }
}
