import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import type { Job } from '@/lib/api'

/** Operations are silent before their first stage (loading, reading, projecting): say so. */
function progressText(p: Job['progress']) {
  if (!p.stage) return 'Working…'
  const count = p.total ? `${p.done} / ${p.total}` : `${p.done}`
  return `${p.stage} ${count} ${p.unit} ${p.detail}`.trim()
}

function JobCard({ job }: { job: Job }) {
  const p = job.progress
  const active = job.status === 'running' || job.status === 'queued'
  return (
    <Card size="sm">
      <CardContent className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium">
            {job.kind} <span className="font-mono text-xs text-muted-foreground">{job.id}</span>
          </span>
          {job.status === 'succeeded' && (
            <Badge variant="secondary" className="gap-1">
              <CheckCircle2 className="size-3" /> done
            </Badge>
          )}
          {job.status === 'failed' && (
            <Badge variant="destructive" className="gap-1">
              <AlertCircle className="size-3" /> failed
            </Badge>
          )}
          {active && (
            <Badge variant="outline" className="gap-1">
              <Loader2 className="size-3 animate-spin" /> {job.status}
            </Badge>
          )}
        </div>
        {active && (
          <>
            <Progress value={p.fraction === null ? null : p.fraction * 100} />
            <p className="text-xs text-muted-foreground">{progressText(p)}</p>
          </>
        )}
        {job.problems.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-4 text-xs text-destructive">
            {job.problems.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        )}
        {job.output_exists && (
          <p className="text-xs text-muted-foreground">Tick “Overwrite existing outputs” and run again to replace it.</p>
        )}
        {job.result && (
          <dl className="space-y-0.5 text-xs">
            {Object.entries(job.result).map(([k, v]) => (
              <div key={k} className="flex gap-2">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="min-w-0 break-all">{String(v)}</dd>
              </div>
            ))}
          </dl>
        )}
      </CardContent>
    </Card>
  )
}

export function JobsPanel({ jobs }: { jobs: Job[] }) {
  return (
    <aside className="space-y-3">
      <h2 className="text-sm font-semibold text-muted-foreground">Jobs</h2>
      {jobs.length === 0 && <p className="text-sm text-muted-foreground">Nothing has run yet.</p>}
      {jobs.map((j) => (
        <JobCard key={j.id} job={j} />
      ))}
    </aside>
  )
}
