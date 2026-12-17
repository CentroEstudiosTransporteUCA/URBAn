/**
 * Geometry rules for the road network, kept free of UI so they can be tested.
 *
 * A lane only exists inside a link: a drawn lane is clipped to the link it overlaps most
 * (so overshooting a link's edge is fine — the overshoot is cut off) and takes that link's id.
 * The polygon boolean maths is `polygon-clipping` (the engine behind Turf's `intersect`).
 */
import polygonClipping from 'polygon-clipping'

export type Vertex = number[]

type Pt = [number, number]
const closedRing = (vertices: Vertex[]): Pt[] => {
  const ring = vertices.map((v) => [v[0], v[1]] as Pt)
  const [first, last] = [ring[0], ring[ring.length - 1]]
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]])
  return ring
}

/** Absolute polygon area (shoelace). */
export function area(vertices: Vertex[]): number {
  let sum = 0
  for (let i = 0; i < vertices.length; i++) {
    const [x1, y1] = vertices[i]
    const [x2, y2] = vertices[(i + 1) % vertices.length]
    sum += x1 * y2 - x2 * y1
  }
  return Math.abs(sum) / 2
}

/** A lane must have at least this share of its drawn area over a link, or it is rejected. */
export const MIN_OVERLAP = 0.3

export interface ClipResult {
  /** Index into the `links` that were passed in. */
  link: number
  vertices: Vertex[]
}

/** Largest outer ring of `a ∩ b`, or null when they do not overlap. */
function intersect(a: Vertex[], b: Vertex[]): Vertex[] | null {
  const pieces = polygonClipping.intersection([closedRing(a)], [closedRing(b)])
  let best: Vertex[] | null = null
  let bestArea = 0
  for (const polygon of pieces) {
    const outer = polygon[0].slice(0, -1) // drop the closing duplicate
    const a = area(outer)
    if (a > bestArea) [best, bestArea] = [outer, a]
  }
  return best
}

/** Clip `drawn` to the link it overlaps most; null if no link overlaps enough. */
export function clipToLinks(drawn: Vertex[], links: Vertex[][]): ClipResult | null {
  const total = area(drawn)
  let best: ClipResult | null = null
  let bestArea = 0
  links.forEach((link, index) => {
    const piece = intersect(drawn, link)
    const pieceArea = piece ? area(piece) : 0
    if (piece && pieceArea > bestArea) [best, bestArea] = [{ link: index, vertices: piece }, pieceArea]
  })
  return best && bestArea >= total * MIN_OVERLAP ? best : null
}

/** Re-clip an existing lane after its link changed; null when nothing of it is left. */
export function reclip(lane: Vertex[], link: Vertex[]): Vertex[] | null {
  const piece = intersect(lane, link)
  return piece && area(piece) > 1 ? piece : null
}

/** Next free positive id (max + 1). */
export function nextId(ids: (number | null | undefined)[]): number {
  return Math.max(0, ...ids.filter((i): i is number => typeof i === 'number')) + 1
}
