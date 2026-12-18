import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, Crosshair, Download, FileOutput, Film, Gauge, Map, Settings2, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { FieldRow, NativeSelect } from '@/components/field-row'
import { FileField } from '@/components/file-field'
import { JobsPanel } from '@/components/jobs-panel'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ZoneEditor } from '@/components/zone-editor'
import { $api, problemsOf, type Job, type ProjectState, type ProjectView, type Step } from '@/lib/api'
import { cn } from '@/lib/utils'

export type Panel = 'setup' | 'motion' | 'zones' | 'track' | 'postprocess' | 'render'
const PANELS: { id: Panel; label: string; hint: string; icon: LucideIcon; step?: Step }[] = [
  { id: 'setup', label: 'Setup', hint: 'Camera & scale', icon: Settings2 },
  { id: 'motion', label: 'Scale & motion', hint: 'Background zones', icon: Gauge, step: 'estimate' },
  { id: 'zones', label: 'Road zones', hint: 'Exclusion, links, lanes', icon: Map },
  { id: 'track', label: 'Track', hint: 'Detect vehicles', icon: Crosshair, step: 'track' },
  { id: 'postprocess', label: 'Postprocess', hint: 'Smooth & export .trj', icon: FileOutput, step: 'postprocess' },
  { id: 'render', label: 'Render', hint: 'Overlay video', icon: Film, step: 'render' },
]

export const PANEL_IDS: Panel[] = PANELS.map((p) => p.id)

export function Workspace({
  id,
  panel,
  onPanel,
  onExit,
}: {
  id: string
  panel: Panel
  onPanel: (p: Panel) => void
  onExit: () => void
}) {
  const queryClient = useQueryClient()
  const path = { params: { path: { project_id: id } } }
  const { data: view } = $api.useQuery('get', '/api/projects/{project_id}', path)
  const { data: jobs = [] } = $api.useQuery('get', '/api/jobs', undefined, {
    refetchInterval: (q) => (q.state.data?.some((j) => j.status === 'running' || j.status === 'queued') ? 700 : 3000),
  })
  const mine = jobs.filter((j) => j.project === id)

  // Finished jobs change what exists on disk (steps, anchor frames): refresh the project.
  const finished = mine.filter((j) => j.status === 'succeeded' || j.status === 'failed').length
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ['get', '/api/projects/{project_id}'] })
  }, [finished, queryClient])

  const [draft, setDraft] = useState<ProjectState | null>(null)
  const save = $api.useMutation('put', '/api/projects/{project_id}')
  if (view && !draft) setDraft(view.state)

  // Autosave the operator's decisions shortly after each edit.
  const dirty = useRef(false)
  const latest = useRef(draft)
  latest.current = draft
  const flush = () => {
    if (!dirty.current || !latest.current) return Promise.resolve()
    dirty.current = false
    return save.mutateAsync({ ...path, body: latest.current }).then(() => undefined)
  }
  const edit = (change: (s: ProjectState) => ProjectState) => {
    dirty.current = true
    setDraft((s) => (s ? change(s) : s))
  }
  useEffect(() => {
    if (!dirty.current) return
    const t = setTimeout(() => void flush(), 700)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft])

  if (!view || !draft) return <p className="p-8 text-muted-foreground">Loading…</p>
  const done = (s?: Step) => (s ? view.steps[s] : false)

  return (
    <div className="grid min-h-screen grid-cols-1 lg:grid-cols-[15rem_minmax(0,1fr)_19rem]">
      <nav className="border-b bg-muted/30 p-4 lg:border-r lg:border-b-0">
        <Button variant="ghost" size="sm" className="mb-3 -ml-2" onClick={onExit}>
          <ArrowLeft /> Projects
        </Button>
        <h1 className="mb-5 px-1 text-lg font-semibold leading-tight">{view.state.name}</h1>
        <ol className="space-y-1">
          {PANELS.map((p, i) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onPanel(p.id)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm transition-colors hover:bg-muted',
                  panel === p.id && 'bg-primary/10 text-primary',
                )}
              >
                <span className="grid size-6 place-items-center rounded-full border text-xs">
                  {done(p.step) ? <Check className="size-3.5 text-emerald-600" /> : i + 1}
                </span>
                <span className="flex-1">
                  <span className="block font-medium">{p.label}</span>
                  <span className="block text-xs text-muted-foreground">{p.hint}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <main className="min-w-0 space-y-4 p-6">
        {panel === 'setup' && <Setup view={view} draft={draft} edit={edit} next={() => onPanel('motion')} />}
        {panel === 'motion' && <Motion view={view} draft={draft} edit={edit} flush={flush} jobs={mine} />}
        {panel === 'zones' && <Zones view={view} draft={draft} edit={edit} />}
        {panel === 'track' && <Track draft={draft} edit={edit} view={view} flush={flush} jobs={mine} />}
        {panel === 'postprocess' && <Postprocess draft={draft} edit={edit} view={view} flush={flush} jobs={mine} />}
        {panel === 'render' && <Render view={view} flush={flush} jobs={mine} />}
      </main>

      <div className="border-t p-4 lg:border-t-0 lg:border-l">
        <JobsPanel jobs={mine} />
      </div>
    </div>
  )
}

type Edit = (change: (s: ProjectState) => ProjectState) => void
interface PanelProps {
  view: ProjectView
  draft: ProjectState
  edit: Edit
}
interface RunProps extends PanelProps {
  flush: () => Promise<void>
  jobs: Job[]
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <Card>
    <CardHeader>
      <CardTitle>{title}</CardTitle>
    </CardHeader>
    <CardContent className="space-y-3">{children}</CardContent>
  </Card>
)

/** Runs one pipeline step on the saved project and says what is missing when it cannot. */
function StepRunner(props: { step: Step; label: string; view: ProjectView; flush: () => Promise<void>; jobs: Job[]; output?: string; download?: 'trj' | 'overlay' }) {
  const run = $api.useMutation('post', '/api/projects/{project_id}/steps/{step}')
  const running = props.jobs.some((j) => j.kind === props.step && (j.status === 'running' || j.status === 'queued'))
  const exists = props.view.steps[props.step]
  const launch = async () => {
    await props.flush()
    run.mutate({ params: { path: { project_id: props.view.id, step: props.step } } })
  }
  return (
    <div className="space-y-2 rounded-lg border bg-muted/30 p-4">
      <div className="flex items-center gap-3">
        <Button disabled={running || run.isPending} onClick={() => void launch()}>
          {exists ? 'Run again' : props.label}
        </Button>
        {exists && !running && (
          <span className="flex items-center gap-1 text-sm text-emerald-600">
            <Check className="size-4" /> Done{props.output ? ` — ${props.output}` : ''}
          </span>
        )}
        {exists && !running && props.download && (
          <a
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'ml-auto')}
            href={`/api/projects/${encodeURIComponent(props.view.id)}/download/${props.download}`}
            download
          >
            <Download /> Download
          </a>
        )}
      </div>
      {run.error && (
        <ul className="list-disc pl-5 text-sm text-destructive">
          {problemsOf(run.error).map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Setup({ view, draft, edit, next }: PanelProps & { next: () => void }) {
  const { data: meta } = $api.useQuery('get', '/api/meta')
  const info = view.video_info
  const scale = draft.scale
  const setScale = (patch: Partial<typeof scale>) => edit((s) => ({ ...s, scale: { ...s.scale, ...patch } }))
  return (
    <>
      <h2 className="text-lg font-semibold">Setup</h2>
      <Section title="Video">
        <p className="break-all text-sm">{draft.video}</p>
        <p className="text-sm text-muted-foreground">
          {info ? `${info.width}×${info.height} · ${info.fps.toFixed(1)} fps · ${info.total_frames} frames` : 'Cannot read this video.'}
        </p>
      </Section>
      <Section title="Camera">
        <div className="grid gap-2 sm:grid-cols-2">
          {(
            [
              ['static', 'Static camera', 'Fixed mount or hovering: the image does not move.'],
              ['moving', 'Moving camera', 'Drone drifts: motion is estimated from background zones you draw.'],
            ] as const
          ).map(([value, title, text]) => (
            <button
              key={value}
              type="button"
              onClick={() => edit((s) => ({ ...s, camera: value }))}
              className={cn('rounded-lg border p-3 text-left', draft.camera === value ? 'border-primary bg-primary/5' : 'hover:bg-muted')}
            >
              <span className="block font-medium">{title}</span>
              <span className="text-xs text-muted-foreground">{text}</span>
            </button>
          ))}
        </div>
      </Section>
      <Section title="Scale (metres per pixel)">
        <FieldRow label="Source">
          <NativeSelect value={scale.mode ?? 'meters_per_pixel'} onChange={(e) => setScale({ mode: e.target.value as 'meters_per_pixel' | 'drone' })}>
            <option value="meters_per_pixel">I know the metres per pixel</option>
            <option value="drone">Compute from drone model + altitude</option>
          </NativeSelect>
        </FieldRow>
        {scale.mode === 'drone' ? (
          <>
            <FieldRow label="Drone model">
              <NativeSelect value={scale.drone_model ?? ''} onChange={(e) => setScale({ drone_model: e.target.value || null })}>
                <option value="">Choose…</option>
                {meta?.config.drone_models.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </NativeSelect>
            </FieldRow>
            <FieldRow label="Altitude (m)" hint="Or give the flight's .SRT file below instead.">
              <Input type="number" step="any" value={scale.altitude_m ?? ''} onChange={(e) => setScale({ altitude_m: e.target.value === '' ? null : Number(e.target.value) })} />
            </FieldRow>
            <FieldRow label=".SRT file">
              <FileField value={scale.srt ?? ''} onChange={(v) => setScale({ srt: v || null })} />
            </FieldRow>
          </>
        ) : (
          <FieldRow label="Metres per pixel" hint="e.g. 0.05 means one pixel is 5 cm on the ground.">
            <Input type="number" step="any" value={scale.meters_per_pixel ?? ''} onChange={(e) => setScale({ meters_per_pixel: e.target.value === '' ? null : Number(e.target.value) })} />
          </FieldRow>
        )}
      </Section>
      <Button onClick={next}>Continue</Button>
    </>
  )
}

function Motion({ view, draft, edit, flush, jobs }: RunProps) {
  const moving = draft.camera === 'moving'
  const size = view.video_info
  return (
    <>
      <h2 className="text-lg font-semibold">Scale & motion</h2>
      {moving && !size ? (
        <p className="text-sm text-destructive">The video cannot be read, so its frame cannot be shown.</p>
      ) : moving && size ? (
        <Section title="Background zones">
          <ZoneEditor
            projectId={view.id}
            frames={[0]}
            size={size}
            kinds={['background']}
            zones={draft.zones}
            onChange={(zones) => edit((s) => ({ ...s, zones: { ...s.zones, background: zones.background } }))}
          />
        </Section>
      ) : (
        <p className="text-sm text-muted-foreground">Static camera: there is no motion to remove, so nothing to draw here. Running this resolves the scale.</p>
      )}
      <StepRunner step="estimate" label="Estimate scale & motion" view={view} flush={flush} jobs={jobs} />
    </>
  )
}

function Zones({ view, draft, edit }: PanelProps) {
  const size = view.video_info
  const waiting = draft.camera === 'moving' && !view.steps.estimate
  if (!size)
    return <p className="text-sm text-destructive">The video cannot be read, so its frame cannot be shown.</p>
  if (waiting)
    return (
      <>
        <h2 className="text-lg font-semibold">Road zones</h2>
        <p className="text-sm text-muted-foreground">With a moving camera these are drawn on reference frames that “Scale & motion” exports. Run that step first.</p>
      </>
    )
  return (
    <>
      <h2 className="text-lg font-semibold">Road zones</h2>
      <ZoneEditor
        key={view.frames.join(',')}
        projectId={view.id}
        size={size}
        frames={view.frames}
        kinds={['exclusion', 'link', 'lane']}
        zones={draft.zones}
        onChange={(zones) =>
          edit((s) => ({ ...s, zones: { ...s.zones, exclusion: zones.exclusion, link: zones.link, lane: zones.lane } }))
        }
      />
    </>
  )
}

function Track({ draft, edit, view, flush, jobs }: RunProps) {
  const { data: meta } = $api.useQuery('get', '/api/meta')
  const t = draft.tracking
  const set = (section: string, key: string, value: string | number) =>
    edit((s) => ({ ...s, tracking: { ...s.tracking, [section]: { ...s.tracking[section], [key]: value } } }))
  const num = (section: string, key: string) => (
    <Input type="number" step="any" value={t[section]?.[key] ?? ''} onChange={(e) => set(section, key, e.target.value === '' ? '' : Number(e.target.value))} />
  )
  const txt = (section: string, key: string) => <Input value={String(t[section]?.[key] ?? '')} onChange={(e) => set(section, key, e.target.value)} />
  const pick = (name: string) => {
    const preset = meta?.config.detector_presets[name] ?? {}
    edit((s) => ({ ...s, tracking: { ...s.tracking, detector: { ...s.tracking.detector, name, ...preset } } }))
  }
  return (
    <>
      <h2 className="text-lg font-semibold">Track</h2>
      <Section title="Detector">
        <FieldRow label="Model">
          <NativeSelect value={String(t.detector?.name ?? '')} onChange={(e) => pick(e.target.value)}>
            {meta?.config.detectors.map((d) => <option key={d}>{d}</option>)}
          </NativeSelect>
        </FieldRow>
        <FieldRow label="Checkpoint" hint="HuggingFace repo id or local path">{txt('detector', 'checkpoint')}</FieldRow>
        <FieldRow label="Weights file">{txt('detector', 'filename')}</FieldRow>
        <FieldRow label="Confidence" hint="0 – 1">{num('detector', 'conf')}</FieldRow>
        <FieldRow label="Tracker threshold" hint="0 – 1, usually below confidence">{num('tracker', 'det_thresh')}</FieldRow>
      </Section>
      <Section title="Run">
        <FieldRow label="Device" hint="cpu · mps · cuda · cuda:0">{txt('runtime', 'device')}</FieldRow>
        <FieldRow label="Process FPS" hint="0 = every frame">{num('input', 'process_fps')}</FieldRow>
        <FieldRow label="From" hint="SS · MM:SS · HH:MM:SS — blank = start">{txt('window', 'start')}</FieldRow>
        <FieldRow label="To" hint="blank = end">{txt('window', 'end')}</FieldRow>
      </Section>
      <StepRunner step="track" label="Track vehicles" view={view} flush={flush} jobs={jobs} />
    </>
  )
}

function Postprocess({ draft, edit, view, flush, jobs }: RunProps) {
  const o = draft.postprocess
  const set = (patch: Partial<typeof o>) => edit((s) => ({ ...s, postprocess: { ...s.postprocess, ...patch } }))
  const n = (key: 'pos_noise' | 'jerk' | 'timestep_precision' | 'exclusion_min_fraction') => (
    <Input type="number" step="any" value={o[key] ?? ''} onChange={(e) => set({ [key]: Number(e.target.value) })} />
  )
  const zones = draft.zones
  return (
    <>
      <h2 className="text-lg font-semibold">Postprocess</h2>
      <Section title="Smoothing">
        <FieldRow label="Position noise">{n('pos_noise')}</FieldRow>
        <FieldRow label="Jerk">{n('jerk')}</FieldRow>
        <FieldRow label="Timestep precision" hint="0 = every frame">{n('timestep_precision')}</FieldRow>
        <FieldRow label="Exclusion fraction" hint="A track is dropped when this share of it lies in an exclusion zone.">{n('exclusion_min_fraction')}</FieldRow>
        <p className="text-xs text-muted-foreground">
          Applies {zones.exclusion?.length ?? 0} exclusion · {zones.link?.length ?? 0} link · {zones.lane?.length ?? 0} lane zones.
        </p>
      </Section>
      <StepRunner step="postprocess" label="Export trajectories (.trj)" view={view} flush={flush} jobs={jobs} output={view.outputs.trj} download="trj" />
    </>
  )
}

function Render({ view, flush, jobs }: Pick<RunProps, 'view' | 'flush' | 'jobs'>) {
  return (
    <>
      <h2 className="text-lg font-semibold">Render</h2>
      <p className="text-sm text-muted-foreground">Draw the exported trajectories back onto the video to check them.</p>
      <StepRunner step="render" label="Render overlay video" view={view} flush={flush} jobs={jobs} output={view.outputs.overlay} download="overlay" />
      {view.overlay_info && <OverlayPlayer projectId={view.id} info={view.overlay_info} />}
    </>
  )
}

function formatDuration(seconds: number): string {
  const total = Math.round(seconds)
  const m = Math.floor(total / 60)
  const s = String(total % 60).padStart(2, '0')
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${s}` : `${m}:${s}`
}

function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB']
  let i = 0
  let n = bytes
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024
    i += 1
  }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

/** The rendered overlay, playable in place, with the facts about the file beneath it. */
function OverlayPlayer({ projectId, info }: { projectId: string; info: NonNullable<ProjectView['overlay_info']> }) {
  const v = info.video
  const facts: [string, string][] = [
    ['Duration', info.duration_s != null ? formatDuration(info.duration_s) : '—'],
    ['Resolution', v ? `${v.width}×${v.height}` : '—'],
    ['Frame rate', v ? `${v.fps.toFixed(1)} fps` : '—'],
    ['Frames', v ? String(v.total_frames) : '—'],
    ['File size', formatBytes(info.size_bytes)],
    ['Rendered', new Date(info.modified * 1000).toLocaleString()],
  ]
  return (
    <Section title="Rendered video">
      <video
        key={info.modified}
        controls
        preload="metadata"
        className="w-full rounded-md bg-black"
        src={`/api/projects/${encodeURIComponent(projectId)}/overlay?v=${info.modified}`}
      />
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </Section>
  )
}
