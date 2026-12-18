import { useQueryClient } from '@tanstack/react-query'
import { FolderPlus, Film } from 'lucide-react'
import { useState } from 'react'
import { FieldRow } from '@/components/field-row'
import { FileField } from '@/components/file-field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { $api, problemsOf } from '@/lib/api'

export function ProjectsScreen({ onOpen }: { onOpen: (id: string) => void }) {
  const { data: projects } = $api.useQuery('get', '/api/projects')
  const queryClient = useQueryClient()
  const create = $api.useMutation('post', '/api/projects', {
    onSuccess: (project) => {
      void queryClient.invalidateQueries({ queryKey: ['get', '/api/projects'] })
      onOpen(project.id)
    },
  })
  const [name, setName] = useState('')
  const [video, setVideo] = useState('')

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">URBAn</h1>
        <p className="text-muted-foreground">One project per video. Everything — scale, zones, tracking, export — happens inside it.</p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>New project</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <FieldRow label="Name">
            <Input value={name} placeholder="e.g. Av. Córdoba × Callao" onChange={(e) => setName(e.target.value)} />
          </FieldRow>
          <FieldRow label="Video">
            <FileField value={video} onChange={setVideo} />
          </FieldRow>
          {create.error && (
            <ul className="list-disc pl-5 text-sm text-destructive">
              {problemsOf(create.error).map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          <Button disabled={!name || !video || create.isPending} onClick={() => create.mutate({ body: { name, video } })}>
            <FolderPlus /> Create project
          </Button>
        </CardContent>
      </Card>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-muted-foreground">Projects</h2>
        {projects?.length === 0 && <p className="text-sm text-muted-foreground">No projects yet.</p>}
        {projects?.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onOpen(p.id)}
            className="flex w-full items-center gap-3 rounded-lg border p-3 text-left hover:bg-muted"
          >
            <Film className="size-5 text-muted-foreground" />
            <span className="flex-1">
              <span className="block font-medium">{p.name}</span>
              <span className="block truncate text-xs text-muted-foreground">{p.video}</span>
            </span>
            {p.steps.postprocess && <Badge variant="secondary">exported</Badge>}
            {p.steps.track && !p.steps.postprocess && <Badge variant="outline">tracked</Badge>}
          </button>
        ))}
      </section>
    </div>
  )
}
