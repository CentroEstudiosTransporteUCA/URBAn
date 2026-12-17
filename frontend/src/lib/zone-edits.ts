/**
 * Pure edit operations for the zone editor. They return the next state plus an optional
 * notice for the operator, and enforce the road-network rules in one place:
 *  - a lane only exists inside a link (clipped on draw and on every edit, id inherited);
 *  - deleting a link deletes its lanes; moving a link re-clips them; renumbering a link
 *    renumbers them.
 */
import type { Zone, ZoneKind } from './api'
import { clipToLinks, nextId, reclip, type Vertex } from './zone-rules'

export type Draft = Zone & { uid: string }
export type Drafts = Record<ZoneKind, Draft[]>
export interface Edit {
  drafts: Drafts
  notice?: string
}

const onFrame = (frame: number) => (z: Draft) => z.reference_frame === frame
const unchanged = (drafts: Drafts, notice: string): Edit => ({ drafts, notice })

export function addDrawn(d: Drafts, kind: ZoneKind, frame: number, vertices: Vertex[], uid: string): Edit {
  const base: Draft = { uid, label: '', reference_frame: frame, vertices, link_id: null, lane_id: null }
  if (kind === 'lane') {
    const links = d.link.filter(onFrame(frame))
    const hit = clipToLinks(vertices, links.map((l) => l.vertices))
    if (!hit)
      return unchanged(
        d,
        links.length
          ? 'A lane has to be drawn over a link — that one was outside every link.'
          : 'Draw the link first, then draw its lanes inside it.',
      )
    const parent = links[hit.link]
    const lane_id = nextId(d.lane.filter((l) => l.link_id === parent.link_id).map((l) => l.lane_id))
    return { drafts: { ...d, lane: [...d.lane, { ...base, vertices: hit.vertices, link_id: parent.link_id, lane_id }] } }
  }
  if (kind === 'link') return { drafts: { ...d, link: [...d.link, { ...base, link_id: nextId(d.link.map((l) => l.link_id)) }] } }
  return { drafts: { ...d, [kind]: [...d[kind], base] } }
}

export function modify(d: Drafts, kind: ZoneKind, uid: string, vertices: Vertex[]): Edit {
  const target = d[kind].find((z) => z.uid === uid)
  if (!target) return { drafts: d }
  const moved = { ...target, vertices }
  const swap = (list: Draft[]) => list.map((z) => (z.uid === uid ? moved : z))

  if (kind === 'lane') {
    const parent = d.link.find((l) => l.link_id === target.link_id && l.reference_frame === target.reference_frame)
    if (!parent) return { drafts: { ...d, lane: swap(d.lane) } }
    const clipped = reclip(vertices, parent.vertices)
    if (!clipped) return unchanged(d, "A lane can't leave its link.")
    moved.vertices = clipped
    return { drafts: { ...d, lane: swap(d.lane) } }
  }
  if (kind === 'link') {
    const children = d.lane.filter((l) => l.link_id === target.link_id && onFrame(target.reference_frame)(l))
    let dropped = 0
    const lanes = d.lane.flatMap((l) => {
      if (!children.includes(l)) return [l]
      const clipped = reclip(l.vertices, vertices)
      if (!clipped) return (dropped++, [])
      return [{ ...l, vertices: clipped }]
    })
    return {
      drafts: { ...d, link: swap(d.link), lane: lanes },
      notice: dropped ? `${dropped} lane(s) no longer overlapped the link and were removed.` : undefined,
    }
  }
  return { drafts: { ...d, [kind]: swap(d[kind]) } }
}

export function remove(d: Drafts, kind: ZoneKind, uid: string): Edit {
  const target = d[kind].find((z) => z.uid === uid)
  if (!target) return { drafts: d }
  const next = { ...d, [kind]: d[kind].filter((z) => z.uid !== uid) }
  if (kind !== 'link') return { drafts: next }
  const orphans = d.lane.filter((l) => l.link_id === target.link_id && onFrame(target.reference_frame)(l))
  return {
    drafts: { ...next, lane: d.lane.filter((l) => !orphans.includes(l)) },
    notice: orphans.length ? `Deleted link ${target.link_id} and its ${orphans.length} lane(s).` : undefined,
  }
}

export function patch(d: Drafts, kind: ZoneKind, uid: string, change: Partial<Zone>): Drafts {
  return { ...d, [kind]: d[kind].map((z) => (z.uid === uid ? { ...z, ...change } : z)) }
}

/** Renumber a link; its lanes follow. Ids must stay unique and positive. */
export function setLinkId(d: Drafts, uid: string, id: number | null): Edit {
  const link = d.link.find((l) => l.uid === uid)
  if (!link) return { drafts: d }
  if (id === null || id < 1) return unchanged(d, 'Link ids start at 1.')
  if (d.link.some((l) => l.uid !== uid && l.link_id === id)) return unchanged(d, `Link ${id} already exists.`)
  const lanes = d.lane.map((l) =>
    l.link_id === link.link_id && l.reference_frame === link.reference_frame ? { ...l, link_id: id } : l,
  )
  return { drafts: { ...d, link: d.link.map((l) => (l.uid === uid ? { ...l, link_id: id } : l)), lane: lanes } }
}

/** Renumber a lane within its link (1–255, unique per link). */
export function setLaneId(d: Drafts, uid: string, id: number | null): Edit {
  const lane = d.lane.find((l) => l.uid === uid)
  if (!lane) return { drafts: d }
  if (id === null || id < 1 || id > 255) return unchanged(d, 'Lane ids are 1–255.')
  if (d.lane.some((l) => l.uid !== uid && l.link_id === lane.link_id && l.lane_id === id))
    return unchanged(d, `Link ${lane.link_id} already has a lane ${id}.`)
  return { drafts: patch(d, 'lane', uid, { lane_id: id }) }
}
