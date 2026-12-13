/**
 * Typed client for the PitWall API.
 *
 * Every endpoint can answer with an explicit `{ available: false, reason }`
 * payload, so the client always returns a discriminated result and the UI can
 * render an honest "no data" state instead of a placeholder number.
 */

const rawApiBase =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ??
  (import.meta.env.VITE_API_BASE as string | undefined) ??
  (import.meta.env.DEV ? '' : 'http://127.0.0.1:8000')

export const API_BASE = rawApiBase.trim().replace(/\/+$/, '')

export interface Unavailable {
  available: false
  reason: string
  source: 'unavailable'
}

export function isUnavailable(value: unknown): value is Unavailable {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { available?: unknown }).available === false
  )
}

/**
 * Normalise a team colour to a CSS colour.
 *
 * OpenF1 reports the colour as a bare hex string ("3671C6") with no leading
 * "#".  Handing that to an SVG `fill` is invalid, so the browser silently
 * ignores it and the marker falls back to the default colour.
 */
export function teamColour(raw: string | null | undefined): string {
  if (!raw) return '#71717a'
  let text = raw.trim()
  if (!text) return '#71717a'
  if (!text.startsWith('#')) text = `#${text}`
  if (text.length === 4) {
    text = `#${text[1]}${text[1]}${text[2]}${text[2]}${text[3]}${text[3]}`
  }
  return text.length === 7 ? text : '#71717a'
}

export interface DriverPosition {
  driver_number: number
  code: string
  name: string
  team: string
  team_colour: string
  position: number | null
  x: number | null
  y: number | null
  z: number | null
  view_x: number | null
  view_y: number | null
  /** Where the car will be on the next frame, for smooth interpolation. */
  next_view_x?: number | null
  next_view_y?: number | null
  speed: number | null
  throttle: number | null
  brake: number | null
  gear: number | null
  rpm: number | null
  drs: number | null
  drs_open: boolean
  gap_to_leader: number | null
  interval: number | null
  compound: string | null
  tyre_age: number | null
  lap: number | null
  last_lap_s: number | null
  best_lap_s: number | null
  speed_trap: number | null
  on_track: boolean
  /** Whether the timing feed is still reporting for this driver. */
  reporting: boolean
}

export interface OutlineCorner {
  number: number
  letter: string
  x: number
  y: number
}

export interface CircuitOutline {
  available: true
  source: string
  circuit: string
  year: number
  points: { x: number; y: number }[]
  corners: OutlineCorner[]
  start_finish: { x: number; y: number } | null
  view_box: { width: number; height: number }
  projection: {
    min_x: number
    max_x: number
    min_y: number
    max_y: number
    flip_y: boolean
    scale: number
  }
  metadata: Record<string, unknown>
}

export interface RaceFrame {
  available: true
  type?: string
  session_key: number
  circuit: string
  year: number
  timestamp: string
  elapsed_s: number
  flag_state: 'GREEN' | 'YELLOW' | 'VSC' | 'SAFETY_CAR' | 'RED'
  replay_speed: number
  lap: number | null
  total_laps: number | null
  drivers: DriverPosition[]
  source: string
  session_meta?: Record<string, unknown>
}

export interface CurrentSession {
  available: boolean
  source: string
  mode?: string
  session_key?: number
  circuit?: string
  year?: number
  meeting_name?: string
  location?: string
  session_type?: string
  session_status?: string | null
  date_start?: string
  date_end?: string
  total_laps?: number | null
  status?: string
  reason?: string
  next_session?: Record<string, unknown>
  upcoming_race?: {
    session_key?: number
    circuit_short_name: string
    meeting_name?: string
    session_name?: string
    date_start: string
    date_end?: string
    year?: number
    location?: string
  }
}

export interface StrategyOption {
  strategy_id: string
  label: string
  pit_lap: number | null
  compound: string | null
  expected_total_s: number
  p10_s: number
  p50_s: number
  p90_s: number
  delta_vs_current_s: number
  p_beat_rival: number | null
  /** Where the driver would end up under this strategy. */
  position_after: number | null
  /** The car immediately ahead of them afterwards. */
  ahead_of: string | null
  /** The car immediately behind them afterwards. */
  behind_of: string | null
}

export interface StrategyReport {
  available: boolean
  source?: string
  driver_number?: number
  circuit?: string
  year?: number
  lap?: number | null
  total_laps?: number | null
  flag_state?: string
  tyre?: {
    compound: string | null
    age_laps: number | null
    stint_number: number | null
    laps_remaining: number | null
    degradation_s: number | null
    projected_cliff_lap: number | null
    cliff_laps_away: number | null
  }
  pace?: {
    rival_code: string | null
    rival_driver_number: number | null
    gap_to_rival_s: number | null
    pace_delta_s_per_lap: number | null
    reference: string | null
  }
  options?: StrategyOption[]
  optimal_pit_lap?: number | null
  optimal_window?: number[] | null
  recommendation?: string
  recommendation_reason?: string
  alerts?: { type: string; lap: number | null; driver_number: number; payload: Record<string, unknown> }[]
  messages?: { date: string | null; message: string; lap_number: number | null }[]
  modelled_compounds?: string[]
  compound_tradeoff?: {
    offset_s_per_lap: Record<string, number>
    agreement: number
    samples: number
    reliable: boolean
    note: string
  }
  reason?: string
}

export interface WeatherReading {
  date: string | null
  air_temperature: number | null
  track_temperature: number | null
  humidity: number | null
  pressure: number | null
  wind_speed: number | null
  wind_direction: number | null
  rainfall: number | null
}

export interface WeatherReport {
  available: boolean
  source?: string
  rain_risk_percent?: number | null
  condition?: 'clear' | 'slippery' | 'wet'
  clear_reports?: number
  slippery_reports?: number
  readings?: WeatherReading[]
  current?: WeatherReading
  note?: string
  reason?: string
  reason_detail?: string
}

export interface RadioMessage {
  date: string | null
  driver_number: number | null
  team: string | null
  text: string
  recording_url?: string | null
  duration: number | null
}

export interface RadioReport {
  available: boolean
  source?: string
  reason?: string
  count?: number
  detail?: string
  messages: RadioMessage[]
}

export interface ChatResponse {
  available: boolean
  source?: string
  message?: string
  reason?: string
  driver_number?: number
  strategy?: { strategy_id: string; stints: { compound: string; start_lap: number; end_lap: number }[] }
  key_numbers?: Record<string, number>
  n_sims?: number
}

export interface DriverStanding {
  position: number
  position_delta?: number
  driver_number: number
  code: string
  name: string
  team: string
  team_logo_svg: string
  points: number
  wins: number
  podiums: number
  gap_to_leader?: number
  title_status?: 'clinched' | 'in_contention' | 'eliminated'
  title_probability: number
  scenario_summary: string
  required_results: string[]
  is_champion?: boolean
}

export interface ConstructorStanding {
  position: number
  position_delta?: number
  team_name: string
  team_logo_svg: string
  points: number
  wins: number
  podiums: number
  gap_to_leader?: number
  title_status?: 'clinched' | 'in_contention' | 'eliminated'
  title_probability?: number
  is_champion?: boolean
}

export interface ChampionshipHubResponse {
  available: boolean
  source: string
  season: string
  rounds_completed: number
  total_rounds: number
  rounds_remaining: number
  sprints_remaining: number
  max_driver_points_remaining: number
  max_constructor_points_remaining: number
  drivers: DriverStanding[]
  constructors: ConstructorStanding[]
}

export interface ReplaySession {
  session_key: number
  year: number
  meeting_name: string
  circuit: string
  location: string
  country: string
  date: string
  total_laps: number
  winner?: string
  highlight?: string
  cached: boolean
  active: boolean
}

export interface ReplaySessionsResponse {
  available: boolean
  active_session_key: number | null
  years?: number[]
  selected_year?: number | null
  total_races?: number
  sessions: ReplaySession[]
}

export interface RequestOptions {
  signal?: AbortSignal
  timeoutMs?: number
}

function buildFetchSignal(options?: RequestOptions): {
  signal: AbortSignal | undefined
  cleanup: () => void
  didTimeout: () => boolean
} {
  const { signal: externalSignal, timeoutMs } = options ?? {}
  if (!timeoutMs && !externalSignal) {
    return { signal: undefined, cleanup: () => {}, didTimeout: () => false }
  }
  const controller = new AbortController()
  let timedOut = false
  let timerId: ReturnType<typeof setTimeout> | null = null

  const onExternalAbort = () => controller.abort()
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort()
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }
  if (timeoutMs && timeoutMs > 0) {
    timerId = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      if (timerId !== null) clearTimeout(timerId)
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort)
    },
    didTimeout: () => timedOut,
  }
}

async function getJson<T>(path: string, options?: RequestOptions): Promise<T | Unavailable> {
  const { signal, cleanup, didTimeout } = buildFetchSignal(options)
  try {
    const response = await fetch(`${API_BASE}${path}`, signal ? { signal } : undefined)
    if (!response.ok) {
      return { available: false, reason: `http_${response.status}`, source: 'unavailable' }
    }
    const data = (await response.json()) as T
    return data
  } catch (error) {
    if (didTimeout()) {
      return { available: false, reason: 'request_timeout', source: 'unavailable' }
    }
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { available: false, reason: 'request_aborted', source: 'unavailable' }
    }
    return {
      available: false,
      reason: error instanceof Error ? error.message : 'network_error',
      source: 'unavailable',
    }
  } finally {
    cleanup()
  }
}

async function postJson<T>(
  path: string,
  body: unknown,
  options?: RequestOptions,
): Promise<T | Unavailable> {
  const { signal, cleanup, didTimeout } = buildFetchSignal(options)
  try {
    const response = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    })
    if (!response.ok) {
      return { available: false, reason: `http_${response.status}`, source: 'unavailable' }
    }
    return (await response.json()) as T
  } catch (error) {
    if (didTimeout()) {
      return { available: false, reason: 'request_timeout', source: 'unavailable' }
    }
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { available: false, reason: 'request_aborted', source: 'unavailable' }
    }
    return {
      available: false,
      reason: error instanceof Error ? error.message : 'network_error',
      source: 'unavailable',
    }
  } finally {
    cleanup()
  }
}

export interface NextRaceSession {
  code: string
  name: string
  date_start: string
}

export interface NextRaceResponse {
  available: boolean
  source: string
  status: 'upcoming' | 'weekend_in_progress' | 'off_season'
  season: string | null
  round: number | null
  race_name: string | null
  circuit_id: string | null
  circuit_name: string | null
  locality: string | null
  country: string | null
  date_start: string | null
  next_session: NextRaceSession | null
  sessions: NextRaceSession[]
  specs: {
    short_name: string
    country: string
    laps: number
    lap_length_km: number
    race_distance_km: number
    corners: number
    overtake_zones: string
    lap_record: string | null
    qualifying_record?: string | null
    full_name?: string
    location_detail?: string
    lap_length_mi?: number
    main_straight_km?: number
    accent: string
    svg_path: string
    start_finish?: { x: number; y: number } | null
    outline_points: { x: number; y: number }[] | null
  }
}

export interface RaceWeekTrack {
  viewBox: string
  svg_path: string
  start_finish: { x: number; y: number } | null
  points_3d: { x: number; y: number; z: number }[]
}

export interface RaceWeekCurrentResponse extends Omit<NextRaceResponse, 'specs'> {
  synced_at?: string | null
  location_detail?: string | null
  latest_completed_round?: number | null
  latest_completed_name?: string | null
  track: RaceWeekTrack
  specs: NextRaceResponse['specs']
}

export interface CalendarRace {
  season: string
  round: string
  raceName: string
  date: string
  time?: string
  Circuit: {
    circuitId: string
    circuitName: string
    Location: {
      locality: string
      country: string
    }
  }
}

export interface CalendarResponse {
  available: boolean
  source: string
  year: string | null
  races: CalendarRace[]
}

export interface TelemetrySessionInfo {
  session_key: number
  session_name: string
  session_type: string
  date_start: string
  date_end: string
}

export interface TelemetryWeekend {
  meeting_key: number
  meeting_name: string
  circuit_short_name: string
  country_name: string
  location: string
  year: number
  date_start: string
  sessions: TelemetrySessionInfo[]
}

export interface TelemetryWeekendsResponse {
  available: boolean
  source: string
  year: number
  years: number[]
  weekends: TelemetryWeekend[]
}

export interface TelemetryLap {
  lap_number: number
  date_start: string | null
  date_end: string | null
  lap_duration: number | null
  s1: number | null
  s2: number | null
  s3: number | null
  s1_status: 'purple' | 'green' | 'yellow' | null
  s2_status: 'purple' | 'green' | 'yellow' | null
  s3_status: 'purple' | 'green' | 'yellow' | null
  is_pit_out_lap: boolean
  st_speed: number | null
}

export interface TelemetryDriver {
  driver_number: number
  code: string
  full_name: string
  team_name: string
  team_colour: string
  position: number
  gap_to_leader: number | string | null
  interval: number | string | null
  best_lap_s: number | null
  best_lap_obj: TelemetryLap | null
  last_lap_s: number | null
  laps_completed: number
  laps: TelemetryLap[]
}

export interface TelemetrySummaryResponse {
  available: boolean
  source: string
  session: Record<string, unknown>
  overall_best: {
    lap_s: number | null
    s1: number | null
    s2: number | null
    s3: number | null
  }
  weather: {
    air_temperature: number | null
    track_temperature: number | null
    humidity: number | null
    wind_speed: number | null
    rainfall: number | null
  } | null
  drivers: TelemetryDriver[]
}

export interface CarDataSample {
  t: number
  speed: number
  throttle: number
  brake: number
  gear: number
  rpm: number
  drs: number | null
}

export interface CarDataResponse {
  available: boolean
  source: string
  session_key: number
  driver_number: number
  has_drs: boolean
  sample_count: number
  samples: CarDataSample[]
}

export interface StintLapPoint {
  lap_number: number
  lap_duration: number
  tyre_age: number
  is_pit_out_lap: boolean
}

export interface StintInfo {
  stint_number: number
  compound: string
  lap_start: number
  lap_end: number
  total_laps: number
  tyre_age_at_start: number
  is_fresh: boolean
  avg_pace_s: number | null
  best_pace_s: number | null
  deg_s_per_lap: number | null
  laps: StintLapPoint[]
}

export interface PitStopInfo {
  lap_number: number
  pit_duration: number | null
  stop_duration: number | null
}

export interface StrategyDriverRow {
  driver_number: number
  code: string
  full_name: string
  team_name: string
  team_colour: string
  position: number
  stints: StintInfo[]
  pit_stops: PitStopInfo[]
}

export interface SessionStrategyResponse {
  available: boolean
  source: string
  session_key: number
  max_lap: number
  drivers: StrategyDriverRow[]
}

export interface CommsRadioClip {
  id: string
  date: string | null
  driver_number: number | null
  code: string
  full_name: string
  team_name: string
  team_colour: string
  headshot_url: string | null
  recording_url: string | null
}

export interface CommsRaceControlItem {
  id: string
  date: string | null
  lap_number: number | null
  category: string | null
  flag: string | null
  scope: string | null
  sector: number | null
  driver_number: number | null
  message: string
  event_type:
    | 'GREEN'
    | 'YELLOW'
    | 'DOUBLE_YELLOW'
    | 'RED'
    | 'SAFETY_CAR'
    | 'VSC'
    | 'BLUE'
    | 'CHECKERED'
    | 'PENALTY'
    | 'INVESTIGATION'
    | 'TRACK_LIMITS'
    | 'INFO'
  filter_group: 'flags_sc' | 'investigations' | 'track_limits' | 'other'
}

export interface SessionCommsResponse {
  available: boolean
  source: string
  session: Record<string, unknown>
  drivers: {
    driver_number: number
    code: string
    full_name: string
    team_name: string
    team_colour: string
  }[]
  flag_banner: { status: string; message: string }
  radio: CommsRadioClip[]
  race_control: CommsRaceControlItem[]
}

export interface PaddockBriefResponse {
  available: boolean
  source: string
  latest_completed_gp: {
    round: number
    season: string
    race_name: string
    circuit_name: string
    date: string
    winner: string
    winner_team?: string
    p2: string | null
    p3: string | null
    fastest_lap: string | null
  } | null
  calendar_strip: {
    round: number
    race_name: string
    short_name: string
    country: string
    date: string
    status: 'DONE' | 'LIVE' | 'NEXT' | 'UPCOMING'
    winner: string | null
  }[]
}

export interface WeekendQualifyingRow {
  position: number | null
  driver_number: number | null
  code: string
  name: string
  team: string
  q1: string | null
  q2: string | null
  q3: string | null
}

export interface WeekendSprintRow {
  position: number | null
  driver_number: number | null
  code: string
  name: string
  team: string
  points: number
  status: string
  time: string | null
}

export interface WeekendResultsResponse {
  available: boolean
  source: string
  year: string
  round: number
  has_sprint: boolean
  qualifying: WeekendQualifyingRow[]
  sprint: WeekendSprintRow[]
}

export const api = {
  paddockBrief: () => getJson<PaddockBriefResponse>('/api/paddock-brief'),
  weekendResults: (year: number | string, round: number) =>
    getJson<WeekendResultsResponse>(`/api/weekend/${encodeURIComponent(String(year))}/${round}/results`),
  telemetryWeekends: (year?: number) =>
    getJson<TelemetryWeekendsResponse>(`/api/telemetry/weekends${year ? `?year=${year}` : ''}`),
  telemetrySessionSummary: (sessionKey: number) =>
    getJson<TelemetrySummaryResponse>(`/api/telemetry/session/${sessionKey}/summary`),
  telemetrySessionStrategy: (sessionKey: number) =>
    getJson<SessionStrategyResponse>(`/api/telemetry/session/${sessionKey}/strategy`),
  telemetrySessionComms: (sessionKey: number) =>
    getJson<SessionCommsResponse>(`/api/telemetry/session/${sessionKey}/comms`),
  telemetryCarData: (sessionKey: number, driverNumber: number, dateStart: string, dateEnd: string) => {
    const params = new URLSearchParams({
      driver_number: String(driverNumber),
      date_start: dateStart,
      date_end: dateEnd,
    })
    return getJson<CarDataResponse>(`/api/telemetry/session/${sessionKey}/car-data?${params.toString()}`)
  },
  nextRace: () => getJson<NextRaceResponse>('/api/next-race'),
  raceWeekCurrent: () => getJson<RaceWeekCurrentResponse>('/api/race-week/current'),
  calendar: (year?: number | string) =>
    getJson<CalendarResponse>(`/api/calendar${year ? `?year=${encodeURIComponent(String(year))}` : ''}`),
  currentSession: () => getJson<CurrentSession>('/api/sessions/current'),
  outline: (circuit: string, year?: number) =>
    getJson<CircuitOutline>(
      `/api/circuits/${encodeURIComponent(circuit)}/outline${year ? `?year=${year}` : ''}`,
    ),
  currentOutline: (options?: RequestOptions & { sessionKey?: number | null }) => {
    const sk = options?.sessionKey
    const qs = sk != null ? `?session_key=${encodeURIComponent(String(sk))}` : ''
    return getJson<CircuitOutline>(`/api/outline/current${qs}`, options)
  },
  frame: (at?: number, options?: RequestOptions & { sessionKey?: number | null }) => {
    const params = new URLSearchParams()
    if (at !== undefined) params.set('at', String(at))
    if (options?.sessionKey != null) params.set('session_key', String(options.sessionKey))
    const qs = params.toString()
    return getJson<RaceFrame>(`/api/positions${qs ? `?${qs}` : ''}`, options)
  },
  timing: (at?: number, options?: RequestOptions & { sessionKey?: number | null }) => {
    const params = new URLSearchParams()
    if (at !== undefined) params.set('at', String(at))
    if (options?.sessionKey != null) params.set('session_key', String(options.sessionKey))
    const qs = params.toString()
    return getJson<Omit<RaceFrame, 'drivers'> & { timing: DriverPosition[]; drivers?: DriverPosition[] }>(
      `/api/timing${qs ? `?${qs}` : ''}`,
      options,
    )
  },
  strategies: (driverNumber?: number, at?: number, sessionKey?: number | null) => {
    const params = new URLSearchParams()
    if (driverNumber !== undefined) params.set('driver_number', String(driverNumber))
    if (at !== undefined) params.set('at', String(at))
    if (sessionKey != null) params.set('session_key', String(sessionKey))
    const query = params.toString()
    return getJson<StrategyReport>(`/api/strategies${query ? `?${query}` : ''}`)
  },
  weather: () => getJson<WeatherReport>('/api/weather'),
  radio: () => getJson<RadioReport>('/api/radio'),
  messages: () => getJson<{ available: boolean; messages: { date: string | null; message: string; lap_number: number | null }[] }>('/api/messages'),
  drivers: () => getJson<{ available: boolean; drivers: Record<string, unknown>[] }>('/api/drivers'),
  championshipHub: (year?: number | string) =>
    getJson<ChampionshipHubResponse>(
      `/api/championship/hub${year ? `?year=${encodeURIComponent(String(year))}` : ''}`,
    ),
  driverStandings: () => getJson<DriverStanding[]>('/api/championship/drivers'),
  constructorStandings: () => getJson<ConstructorStanding[]>('/api/championship/constructors'),
  replayControl: (
    action: string,
    speed?: number,
    at?: number,
    options?: RequestOptions & { sessionKey?: number | null },
  ) => {
    const params = new URLSearchParams({ action })
    if (speed !== undefined) params.set('speed', String(speed))
    if (at !== undefined) params.set('at', String(at))
    if (options?.sessionKey != null) params.set('session_key', String(options.sessionKey))
    return getJson<Record<string, unknown>>(`/api/replay/control?${params.toString()}`, options)
  },
  replaySessions: (year?: number) =>
    getJson<ReplaySessionsResponse>(
      `/api/replay/sessions${year ? `?year=${year}` : ''}`,
    ),
  selectReplay: (sessionKey: number, options?: RequestOptions) =>
    postJson<{
      available: boolean
      switched: boolean
      session_key: number
      duration_s?: number
      first_active_elapsed_s?: number
      message: string
    }>(
      '/api/replay/select',
      { session_key: sessionKey },
      { timeoutMs: 30_000, ...options },
    ),
  chat: (
    query: string,
    driverNumber?: number,
    sessionKey?: number | null,
    at?: number,
    history?: Array<{ role: string; text: string }>,
  ) =>
    postJson<ChatResponse>('/api/chat', {
      query,
      driver_number: driverNumber ?? null,
      session_key: sessionKey ?? null,
      at: at ?? null,
      history: history ?? null,
    }),
}

export function formatGap(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '—'
  if (seconds >= 999) return '+1 LAP'
  if (seconds <= 0) return 'LEADER'
  return `+${seconds.toFixed(3)}s`
}

export function formatLapTime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '—'
  const minutes = Math.floor(seconds / 60)
  const rest = seconds - minutes * 60
  return `${minutes}:${rest.toFixed(3).padStart(6, '0')}`
}

/** The race clock, as hours, minutes and seconds. */
export function formatClock(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) {
    return '-'
  }
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  // Spelled out, so nobody has to guess whether "0:27:25" is minutes or
  // hours.
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`
  }
  return `${minutes}m ${String(secs).padStart(2, '0')}s`
}
