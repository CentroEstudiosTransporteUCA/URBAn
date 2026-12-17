import { Pencil, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ZoneMap, type MapZone } from '@/components/zone-map'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Zones, ZoneKind } from '@/lib/api'
import { addDrawn, modify, patch, remove, setLaneId, setLinkId, type Draft, type Drafts, type Edit } from '@/lib/zone-edits'
import { cn } from '@/lib/utils'

export const KIND_INFO: Record<ZoneKind, { title: string; help: string; color: string }> = {
  background: { title: 'Background', help: 'Static ground the camera motion is measured from (no moving traffic).', color: '#22c55e' },
  exclusion: { title: 'Exclusion', help: 'Areas to ignore: tracks inside (parking, buildings, other road levels) are dropped.', color: '#ef4444' },
  link: { title: 'Links', help: 'One polygon per direction of travel. Link ids are numbered for you.', color: '#3b82f6' },
  lane: { title: 'Lanes', help: 'Draw each lane over its link: it is cut to the link’s edge and joins it automatically.', color: '#f59e0b' },
}
const COLORS = Object.fromEntries(Object.entries(KIND_INFO).map(([k, v]) => [k, v.color])) as Record<ZoneKind, string>
const KINDS = Object.keys(KIND_INFO) as ZoneKind[]

const toDrafts = (zones: Zones): Drafts =>
  Object.fromEntries(KINDS.map((k) => [k, (zones[k] ?? []).map((z) => ({ ...z, uid: crypto.randomUUID() }))])) as unknown as Drafts
const strip = (drafts: Drafts): Zones =>
  Object.fromEntries(
    KINDS.map((k) => [k, drafts[k].map(({ uid: _uid, ...zone }) => zone)]),
  ) as unknown as Zones

interface Props {
  projectId: string
  frames: number[]
  /** Which zone kinds this editor offers. */
  kinds: ZoneKind[]
  zones: Zones
  /** Pixel size of the reference frames (the video's). */
  size: { width: number; height: number }
  onChange: (zones: Zones) => void
}

export function ZoneEditor({ projectId, frames, kinds, zones, size, onChange }: Props) {
  // Seeded once per mount: the editor is the only writer of zones while it is on screen.
  const [drafts, setDrafts] = useState(() => toDrafts(zones))
  const draftsRef = useRef(drafts)
  draftsRef.current = drafts
  const [kind, setKind] = useState<ZoneKind>(kinds[0])
  const [frame, setFrame] = useState(frames[0] ?? 0)
  const [drawing, setDrawing] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const first = useRef(true)

  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    onChange(strip(drafts))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts])

  const apply = (edit: Edit) => {
    setDrafts(edit.drafts)
    setNotice(edit.notice ?? '')
  }
  const onFrame = (z: Draft) => z.reference_frame === frame

  // Everything on this frame is shown (so zones can snap to each other); `kind` decides what is editable.
  const mapZones: MapZone[] = useMemo(
    () => kinds.concat(kinds.includes('lane') ? ['link'] : []).flatMap((k) => drafts[k].filter(onFrame).map((z) => ({ uid: z.uid, kind: k, vertices: z.vertices }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [drafts, frame, kinds],
  )
  const linksHere = drafts.link.filter(onFrame)
  const canDraw = kind !== 'lane' || linksHere.length > 0

  const linkIds = (k: 'link' | 'lane') => drafts[k].filter(onFrame)
  const lanesOf = (linkId: number | null | undefined) => drafts.lane.filter((l) => onFrame(l) && l.link_id === linkId)

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {kinds.map((k) => (
            <Button
              key={k}
              size="sm"
              variant={k === kind ? 'default' : 'outline'}
              onClick={() => {
                setKind(k)
                setDrawing(false)
                setSelected(null)
                setNotice('')
              }}
            >
              <span className="size-2 rounded-full" style={{ background: KIND_INFO[k].color }} />
              {KIND_INFO[k].title} ({drafts[k].length})
            </Button>
          ))}
          {frames.length > 1 && (
            <select className="h-7 rounded-lg border bg-transparent px-2 text-sm" value={frame} onChange={(e) => setFrame(Number(e.target.value))}>
              {frames.map((f) => (
                <option key={f} value={f}>
                  Frame {f}
                </option>
              ))}
            </select>
          )}
          <Button
            size="sm"
            className="ml-auto"
            variant={drawing ? 'secondary' : 'outline'}
            disabled={!canDraw}
            onClick={() => (setDrawing(!drawing), setSelected(null), setNotice(''))}
          >
            <Pencil /> {drawing ? 'Click corners · double-click to finish · Esc cancels' : `Draw ${KIND_INFO[kind].title.toLowerCase().replace(/s$/, '')}`}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {KIND_INFO[kind].help}{' '}
          {!canDraw ? 'Draw a link first.' : 'Corners snap to other zones. Scroll to zoom, drag to pan; click a zone to edit its corners, Delete removes it.'}
        </p>
        {notice && <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-sm">{notice}</p>}
        <div className="h-[32rem] overflow-hidden rounded-lg border bg-black">
          <ZoneMap
            imageUrl={`/api/projects/${projectId}/frames/${frame}`}
            width={size.width}
            height={size.height}
            zones={mapZones}
            activeKind={kind}
            drawing={drawing}
            selected={selected}
            colors={COLORS}
            onDrawn={(v) => {
              setDrawing(false)
              apply(addDrawn(draftsRef.current, kind, frame, v, crypto.randomUUID()))
            }}
            onModified={(uid, v) => apply(modify(draftsRef.current, kind, uid, v))}
            onDeleted={(uid) => {
              apply(remove(draftsRef.current, kind, uid))
              setSelected(null)
            }}
            onSelect={setSelected}
            onCancel={() => setDrawing(false)}
          />
        </div>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{kind === 'link' || kind === 'lane' ? 'Road network' : KIND_INFO[kind].title} · frame {frame}</h3>

        {(kind === 'link' || kind === 'lane') && (
          <>
            {linkIds('link').length === 0 && <p className="text-sm text-muted-foreground">No links yet. Draw one per direction of travel.</p>}
            {linkIds('link').map((link) => (
              <div key={link.uid} className="rounded-lg border">
                <Row
                  active={selected === link.uid}
                  onClick={() => (setKind('link'), setSelected(link.uid), setDrawing(false))}
                  onDelete={() => (apply(remove(drafts, 'link', link.uid)), setSelected(null))}
                >
                  <span className="size-2 rounded-full bg-blue-500" />
                  <IdInput label="Link" value={link.link_id} onChange={(v) => apply(setLinkId(drafts, link.uid, v))} />
                </Row>
                {lanesOf(link.link_id).map((lane) => (
                  <Row
                    key={lane.uid}
                    nested
                    active={selected === lane.uid}
                    onClick={() => (setKind('lane'), setSelected(lane.uid), setDrawing(false))}
                    onDelete={() => (apply(remove(drafts, 'lane', lane.uid)), setSelected(null))}
                  >
                    <span className="size-2 rounded-full bg-amber-500" />
                    <IdInput label="Lane" value={lane.lane_id} onChange={(v) => apply(setLaneId(drafts, lane.uid, v))} />
                  </Row>
                ))}
              </div>
            ))}
          </>
        )}

        {(kind === 'exclusion' || kind === 'background') && (
          <>
            {drafts[kind].filter(onFrame).length === 0 && <p className="text-sm text-muted-foreground">Nothing drawn yet.</p>}
            {drafts[kind].filter(onFrame).map((z, i) => (
              <div key={z.uid} className={cn('flex items-center gap-2 rounded-lg border p-2', selected === z.uid && 'border-primary')} onClick={() => setSelected(z.uid)}>
                <span className="text-xs text-muted-foreground">{i + 1}</span>
                <Input placeholder="Label (optional)" value={z.label ?? ''} onChange={(e) => setDrafts((d) => patch(d, kind, z.uid, { label: e.target.value }))} />
                <Button size="icon" variant="ghost" onClick={() => (apply(remove(drafts, kind, z.uid)), setSelected(null))}>
                  <Trash2 />
                </Button>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  )
}

function Row(props: { children: React.ReactNode; nested?: boolean; active: boolean; onClick: () => void; onDelete: () => void }) {
  return (
    <div
      className={cn('flex items-center gap-2 p-2', props.nested && 'ml-6 border-l pl-3', props.active && 'bg-primary/10')}
      onClick={props.onClick}
    >
      {props.children}
      <Button
        size="icon"
        variant="ghost"
        className="ml-auto"
        onClick={(e) => {
          e.stopPropagation()
          props.onDelete()
        }}
      >
        <Trash2 />
      </Button>
    </div>
  )
}

function IdInput(props: { label: string; value: number | null | undefined; onChange: (v: number | null) => void }) {
  return (
    <label className="flex items-center gap-1.5 text-sm" onClick={(e) => e.stopPropagation()}>
      {props.label}
      <Input
        className="w-16"
        type="number"
        min={1}
        value={props.value ?? ''}
        onChange={(e) => props.onChange(e.target.value === '' ? null : Number(e.target.value))}
      />
    </label>
  )
}
