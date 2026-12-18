import { describe, expect, it } from 'vitest'
import { addDrawn, modify, remove, setLaneId, setLinkId, type Drafts } from './zone-edits'

const rect = (x0: number, y0: number, x1: number, y1: number) => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
]
const empty: Drafts = { background: [], exclusion: [], link: [], lane: [] }
const withLink = () => addDrawn(empty, 'link', 0, rect(0, 0, 100, 40), 'L').drafts

describe('links and lanes', () => {
  it('numbers links automatically', () => {
    let d = withLink()
    d = addDrawn(d, 'link', 0, rect(0, 60, 100, 100), 'L2').drafts
    expect(d.link.map((l) => l.link_id)).toEqual([1, 2])
  })

  it('refuses a lane when there is no link, and says what to do', () => {
    const e = addDrawn(empty, 'lane', 0, rect(0, 0, 10, 10), 'a')
    expect(e.drafts.lane).toHaveLength(0)
    expect(e.notice).toMatch(/link first/)
  })

  it('refuses a lane drawn outside every link', () => {
    const e = addDrawn(withLink(), 'lane', 0, rect(300, 300, 340, 320), 'a')
    expect(e.drafts.lane).toHaveLength(0)
    expect(e.notice).toMatch(/outside every link/)
  })

  it('attaches a lane to the link it covers: clipped, inherited link id, auto lane id', () => {
    let d = withLink()
    d = addDrawn(d, 'lane', 0, rect(5, 2, 160, 18), 'a').drafts // overshoots the link end
    d = addDrawn(d, 'lane', 0, rect(5, 20, 90, 38), 'b').drafts
    expect(d.lane.map((l) => [l.link_id, l.lane_id])).toEqual([[1, 1], [1, 2]])
    expect(Math.max(...d.lane[0].vertices.map((v) => v[0]))).toBeCloseTo(100)
  })

  it('keeps a moved lane inside its link', () => {
    let d = addDrawn(withLink(), 'lane', 0, rect(5, 2, 90, 18), 'a').drafts
    const uid = d.lane[0].uid
    d = modify(d, 'lane', uid, rect(60, 2, 200, 18)).drafts
    expect(Math.max(...d.lane[0].vertices.map((v) => v[0]))).toBeCloseTo(100)
    const rejected = modify(d, 'lane', uid, rect(500, 500, 600, 520))
    expect(rejected.notice).toMatch(/can't leave/)
    expect(rejected.drafts).toBe(d)
  })

  it('re-clips lanes when their link shrinks, dropping those with nothing left', () => {
    let d = addDrawn(withLink(), 'lane', 0, rect(5, 2, 40, 18), 'a').drafts
    d = addDrawn(d, 'lane', 0, rect(60, 20, 95, 38), 'b').drafts
    const e = modify(d, 'link', 'L', rect(0, 0, 50, 40))
    expect(e.drafts.lane).toHaveLength(1)
    expect(e.notice).toMatch(/1 lane/)
  })

  it('deleting a link deletes its lanes; renumbering a link renumbers them', () => {
    let d = addDrawn(withLink(), 'lane', 0, rect(5, 2, 40, 18), 'a').drafts
    const renumbered = setLinkId(d, 'L', 7).drafts
    expect(renumbered.lane[0].link_id).toBe(7)
    d = remove(d, 'link', 'L').drafts
    expect(d.link).toHaveLength(0)
    expect(d.lane).toHaveLength(0)
  })

  it('keeps ids unique and in range', () => {
    let d = addDrawn(withLink(), 'link', 0, rect(0, 60, 100, 100), 'L2').drafts
    expect(setLinkId(d, 'L2', 1).notice).toMatch(/already exists/)
    d = addDrawn(d, 'lane', 0, rect(5, 2, 40, 18), 'a').drafts
    d = addDrawn(d, 'lane', 0, rect(50, 2, 90, 18), 'b').drafts
    expect(setLaneId(d, d.lane[1].uid, 1).notice).toMatch(/already has a lane 1/)
    expect(setLaneId(d, d.lane[1].uid, 300).notice).toMatch(/1–255/)
  })
})
