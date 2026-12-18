/**
 * The frame viewer + polygon tools, on OpenLayers (static image in a pixel projection).
 * Drawing, vertex editing, selection and snapping are OpenLayers' own interactions
 * (`Draw`, `Modify`, `Select`, `Snap`); this file only wires them to the editor's state.
 * State is the source of truth: the map reports gestures upward and re-syncs from props.
 */
import 'ol/ol.css'
import OlMap from 'ol/Map'
import View from 'ol/View'
import Feature from 'ol/Feature'
import Polygon from 'ol/geom/Polygon'
import { defaults as defaultInteractions } from 'ol/interaction/defaults'
import { Draw, Modify, Select, Snap } from 'ol/interaction'
import ImageLayer from 'ol/layer/Image'
import VectorLayer from 'ol/layer/Vector'
import Projection from 'ol/proj/Projection'
import ImageStatic from 'ol/source/ImageStatic'
import VectorSource from 'ol/source/Vector'
import { Circle as CircleStyle, Fill, Stroke, Style } from 'ol/style'
import type { FeatureLike } from 'ol/Feature'
import { useEffect, useRef } from 'react'
import type { ZoneKind } from '@/lib/api'

export interface MapZone {
  uid: string
  kind: ZoneKind
  vertices: number[][]
}

interface Props {
  imageUrl: string
  width: number
  height: number
  zones: MapZone[]
  activeKind: ZoneKind
  drawing: boolean
  selected: string | null
  colors: Record<ZoneKind, string>
  onDrawn: (vertices: number[][]) => void
  onModified: (uid: string, vertices: number[][]) => void
  onDeleted: (uid: string) => void
  onSelect: (uid: string | null) => void
  onCancel: () => void
}

const hexToRgba = (hex: string, alpha: number) => {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

export function ZoneMap(props: Props) {
  const host = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  latest.current = props
  const handles = useRef<{ source: VectorSource; draw: Draw; select: Select; modify: Modify } | null>(null)

  // Image y grows downward, OpenLayers' grows upward: flip at the boundary, nowhere else.
  const { width, height, imageUrl } = props

  useEffect(() => {
    const toOl = (v: number[]) => [v[0], height - v[1]]
    const fromOl = (c: number[]) => [c[0], height - c[1]]
    const ringOf = (f: FeatureLike | Feature) =>
      (f.getGeometry() as Polygon).getCoordinates()[0].slice(0, -1).map(fromOl)

    const extent = [0, 0, width, height]
    const projection = new Projection({ code: 'frame', units: 'pixels', extent })
    const source = new VectorSource()

    const styleFor = (feature: FeatureLike): Style => {
      const { activeKind, colors } = latest.current
      const kind = feature.get('kind') as ZoneKind
      const active = kind === activeKind
      return new Style({
        fill: new Fill({ color: hexToRgba(colors[kind], active ? 0.28 : 0.1) }),
        stroke: new Stroke({ color: colors[kind], width: active ? 3 : 2, lineDash: active ? undefined : [6, 6] }),
      })
    }
    const selectedStyle = (feature: FeatureLike): Style => {
      const base = styleFor(feature)
      base.setStroke(new Stroke({ color: '#ffffff', width: 4 }))
      base.setImage(new CircleStyle({ radius: 5, fill: new Fill({ color: '#ffffff' }) }))
      return base
    }

    const vectorLayer = new VectorLayer({ source, style: styleFor })
    const select = new Select({
      layers: [vectorLayer],
      filter: (f) => f.get('kind') === latest.current.activeKind,
      style: selectedStyle,
    })
    // Modify only the selected polygon's corners; Snap (added last, as OpenLayers requires)
    // pulls both drawing and editing onto other zones' corners and edges.
    const modify = new Modify({ features: select.getFeatures() })
    const draw = new Draw({ type: 'Polygon', style: () => new Style({ stroke: new Stroke({ color: '#fff', width: 2, lineDash: [4, 4] }), image: new CircleStyle({ radius: 5, fill: new Fill({ color: '#fff' }) }) }) })
    const snap = new Snap({ source, pixelTolerance: 14 })

    const map = new OlMap({
      target: host.current!,
      layers: [new ImageLayer({ source: new ImageStatic({ url: imageUrl, projection, imageExtent: extent }) }), vectorLayer],
      view: new View({ projection, center: [width / 2, height / 2], zoom: 1, maxZoom: 8, extent: [-width, -height, 2 * width, 2 * height] }),
      // Double-click finishes a polygon, so it must not also zoom.
      interactions: defaultInteractions({ doubleClickZoom: false }),
    })
    for (const i of [select, modify, draw, snap]) map.addInteraction(i)
    map.getView().fit(extent, { padding: [8, 8, 8, 8] })

    draw.on('drawend', (e) => latest.current.onDrawn(ringOf(e.feature)))
    modify.on('modifyend', (e) =>
      e.features.forEach((f) => latest.current.onModified(f.get('uid') as string, ringOf(f))),
    )
    select.on('select', (e) => latest.current.onSelect((e.selected[0]?.get('uid') as string | undefined) ?? null))

    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.tagName === 'INPUT'
      if (e.key === 'Escape') latest.current.onCancel()
      if ((e.key === 'Delete' || e.key === 'Backspace') && !typing && latest.current.selected)
        latest.current.onDeleted(latest.current.selected)
    }
    window.addEventListener('keydown', onKey)

    handles.current = { source, draw, select, modify }
    // Initial paint of what is already known.
    syncFeatures(source, latest.current.zones, toOl)
    return () => {
      window.removeEventListener('keydown', onKey)
      map.setTarget(undefined)
      handles.current = null
    }
  }, [imageUrl, width, height])

  // Keep OpenLayers' features equal to the state, touching only what changed so an edit in
  // progress is not disturbed.
  useEffect(() => {
    const h = handles.current
    if (h) syncFeatures(h.source, props.zones, (v) => [v[0], height - v[1]])
  }, [props.zones, height])

  useEffect(() => {
    const h = handles.current
    if (!h) return
    h.draw.setActive(props.drawing)
    h.select.setActive(!props.drawing)
    h.modify.setActive(!props.drawing)
    if (props.drawing) h.select.getFeatures().clear()
    h.source.changed() // restyle: the active kind decides emphasis
  }, [props.drawing, props.activeKind])

  useEffect(() => {
    const h = handles.current
    if (!h) return
    const selected = h.select.getFeatures()
    const current = selected.item(0)?.get('uid') as string | undefined
    if (current === (props.selected ?? undefined)) return
    selected.clear()
    const target = props.selected && h.source.getFeatures().find((f) => f.get('uid') === props.selected)
    if (target) selected.push(target)
  }, [props.selected, props.zones])

  return <div ref={host} className="h-full w-full" />
}

function syncFeatures(source: VectorSource, zones: MapZone[], toOl: (v: number[]) => number[]) {
  const existing = new globalThis.Map(source.getFeatures().map((f) => [f.get('uid') as string, f]))
  const wanted = new Set(zones.map((z) => z.uid))
  for (const [uid, f] of existing) if (!wanted.has(uid)) source.removeFeature(f)
  for (const z of zones) {
    const ring = z.vertices.map(toOl)
    const coords = [[...ring, ring[0]]]
    const f = existing.get(z.uid)
    if (!f) {
      source.addFeature(new Feature({ geometry: new Polygon(coords), uid: z.uid, kind: z.kind }))
    } else {
      const geometry = f.getGeometry() as Polygon
      if (JSON.stringify(geometry.getCoordinates()) !== JSON.stringify(coords)) geometry.setCoordinates(coords)
      if (f.get('kind') !== z.kind) f.set('kind', z.kind)
    }
  }
}
