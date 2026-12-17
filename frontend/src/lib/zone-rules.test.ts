import { describe, expect, it } from 'vitest'
import { area, clipToLinks, nextId, reclip } from './zone-rules'

const rect = (x0: number, y0: number, x1: number, y1: number) => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
]
const link = rect(0, 0, 100, 40)

describe('clipToLinks', () => {
  it('keeps a lane that is fully inside its link', () => {
    const hit = clipToLinks(rect(10, 5, 90, 15), [link])
    expect(hit?.link).toBe(0)
    expect(area(hit!.vertices)).toBeCloseTo(80 * 10)
  })

  it('cuts off an overshoot past the link edge (draw "till the end" without precision)', () => {
    const hit = clipToLinks(rect(10, 5, 140, 15), [link])
    expect(area(hit!.vertices)).toBeCloseTo(90 * 10)
    expect(Math.max(...hit!.vertices.map((v) => v[0]))).toBeCloseTo(100)
  })

  it('picks the link it overlaps most', () => {
    const other = rect(0, 50, 100, 90)
    expect(clipToLinks(rect(10, 45, 90, 70), [link, other])?.link).toBe(1)
  })

  it('rejects a lane drawn outside every link', () => {
    expect(clipToLinks(rect(200, 200, 260, 230), [link])).toBeNull()
  })

  it('rejects a lane that only grazes a link', () => {
    expect(clipToLinks(rect(10, 35, 90, 135), [link])).toBeNull() // 5% inside
  })
})

describe('reclip', () => {
  it('shrinks a lane when its link shrinks, and drops it when nothing is left', () => {
    const lane = rect(10, 5, 90, 15)
    expect(area(reclip(lane, rect(0, 0, 50, 40))!)).toBeCloseTo(40 * 10)
    expect(reclip(lane, rect(200, 200, 300, 300))).toBeNull()
  })
})

describe('nextId', () => {
  it('is max + 1, starting at 1', () => {
    expect(nextId([])).toBe(1)
    expect(nextId([1, null, 3, undefined])).toBe(4)
  })
})
