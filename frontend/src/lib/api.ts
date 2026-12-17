import createClient from 'openapi-fetch'
import createQueryClient from 'openapi-react-query'
import type { components, paths } from './api-types'

// Every type below is generated from the backend's OpenAPI schema (`pnpm gen:api`).
type Schemas = components['schemas']
export type Meta = Schemas['Meta']
export type Job = Schemas['JobView']
export type FsListing = Schemas['FsListing']
export type ProjectView = Schemas['ProjectView']
export type ProjectSummary = Schemas['ProjectSummary']
export type ProjectState = Schemas['ProjectState']
export type Zone = Schemas['Zone']
export type Zones = Schemas['Zones']
export type ZoneKind = keyof Zones
export type Step = 'estimate' | 'track' | 'postprocess' | 'render'

export const client = createClient<paths>()
/** React Query hooks typed from the schema: `$api.useQuery('get', '/api/projects')`. */
export const $api = createQueryClient(client)

/** Problems carried by a 422 (`{problems}` from a step) or FastAPI's `{detail}`. */
export function problemsOf(error: unknown): string[] {
  const e = error as { problems?: string[]; detail?: unknown } | undefined
  if (e?.problems) return e.problems
  if (typeof e?.detail === 'string') return [e.detail]
  return ['Request failed']
}
