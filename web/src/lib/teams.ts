/**
 * Official 2026 F1 Constructor & Driver color tokens (11 constructors, 22 drivers).
 */

export interface TeamToken {
  id: string
  name: string
  shortName: string
  color: string
  logo: string
}

export const TEAM_TOKENS: Record<string, TeamToken> = {
  mercedes: {
    id: 'mercedes',
    name: 'Mercedes',
    shortName: 'MER',
    color: '#00D2BE',
    logo: '/teams/mercedes.jpg',
  },
  ferrari: {
    id: 'ferrari',
    name: 'Ferrari',
    shortName: 'FER',
    color: '#E8002D',
    logo: '/teams/ferrari.png',
  },
  mclaren: {
    id: 'mclaren',
    name: 'McLaren',
    shortName: 'MCL',
    color: '#FF8000',
    logo: '/teams/mclaren.png',
  },
  red_bull: {
    id: 'red_bull',
    name: 'Red Bull Racing',
    shortName: 'RBR',
    color: '#3671C6',
    logo: '/teams/redbull.png',
  },
  aston_martin: {
    id: 'aston_martin',
    name: 'Aston Martin',
    shortName: 'AST',
    color: '#229971',
    logo: '/teams/aston_martin.jpg',
  },
  alpine: {
    id: 'alpine',
    name: 'Alpine',
    shortName: 'ALP',
    color: '#FF87BC',
    logo: '/teams/alpine.png',
  },
  williams: {
    id: 'williams',
    name: 'Williams',
    shortName: 'WIL',
    color: '#64C4FF',
    logo: '/teams/williams.png',
  },
  rb: {
    id: 'rb',
    name: 'Racing Bulls',
    shortName: 'VCARB',
    color: '#6692FF',
    logo: '/teams/vcarb.png',
  },
  haas: {
    id: 'haas',
    name: 'Haas F1 Team',
    shortName: 'HAS',
    color: '#B6BABD',
    logo: '/teams/haas.jpg',
  },
  audi: {
    id: 'audi',
    name: 'Audi',
    shortName: 'AUD',
    color: '#F50537',
    logo: '/teams/audi.png',
  },
  cadillac: {
    id: 'cadillac',
    name: 'Cadillac',
    shortName: 'CAD',
    color: '#C5A059',
    logo: '/teams/cadillac.png',
  },
}

const TEAM_ALIASES: Record<string, string> = {
  mercedes: 'mercedes',
  ferrari: 'ferrari',
  mclaren: 'mclaren',
  'red bull': 'red_bull',
  'red bull racing': 'red_bull',
  redbull: 'red_bull',
  'aston martin': 'aston_martin',
  aston: 'aston_martin',
  alpine: 'alpine',
  williams: 'williams',
  rb: 'rb',
  vcarb: 'rb',
  'racing bulls': 'rb',
  haas: 'haas',
  'haas f1 team': 'haas',
  audi: 'audi',
  sauber: 'audi',
  'kick sauber': 'audi',
  cadillac: 'cadillac',
}

export const DRIVER_TEAM_MAP: Record<string, string> = {
  ANT: 'mercedes',
  RUS: 'mercedes',
  HAM: 'ferrari',
  LEC: 'ferrari',
  NOR: 'mclaren',
  PIA: 'mclaren',
  VER: 'red_bull',
  HAD: 'red_bull',
  ALO: 'aston_martin',
  STR: 'aston_martin',
  GAS: 'alpine',
  COL: 'alpine',
  SAI: 'williams',
  ALB: 'williams',
  LAW: 'rb',
  LIN: 'rb',
  TSU: 'rb',
  BEA: 'haas',
  OCO: 'haas',
  HUL: 'audi',
  BOR: 'audi',
  BOT: 'cadillac',
  PER: 'cadillac',
}

export function getTeamToken(nameOrKey: string | null | undefined): TeamToken {
  const normalized = (nameOrKey ?? '').trim().toLowerCase()
  const key = TEAM_ALIASES[normalized]
  if (key && TEAM_TOKENS[key]) return TEAM_TOKENS[key]
  for (const [alias, target] of Object.entries(TEAM_ALIASES)) {
    if (normalized.includes(alias) && TEAM_TOKENS[target]) {
      return TEAM_TOKENS[target]
    }
  }
  return {
    id: 'unknown',
    name: nameOrKey || 'Unknown',
    shortName: 'F1',
    color: '#71717a',
    logo: '',
  }
}

export function getDriverTeamToken(code: string | null | undefined): TeamToken {
  const key = DRIVER_TEAM_MAP[(code ?? '').trim().toUpperCase()]
  return key && TEAM_TOKENS[key] ? TEAM_TOKENS[key] : getTeamToken('')
}
