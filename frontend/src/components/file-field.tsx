import { ArrowUp, File, Folder, FolderOpen } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { $api } from '@/lib/api'

interface Props {
  value: string
  onChange: (value: string) => void
  /** `file` picks an existing file; `folder` picks a folder and keeps/edits the file name. */
  mode?: 'file' | 'folder'
  placeholder?: string
}

export function FileField({ value, onChange, mode = 'file', placeholder }: Props) {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex gap-2">
      <Input value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        <FolderOpen /> Browse
      </Button>
      {open && (
        <Browser
          mode={mode}
          start={value}
          onClose={() => setOpen(false)}
          onPick={(path) => {
            onChange(path)
            setOpen(false)
          }}
        />
      )}
    </div>
  )
}

const dirname = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) || '/' : '')

function Browser(props: {
  mode: 'file' | 'folder'
  start: string
  onClose: () => void
  onPick: (path: string) => void
}) {
  const [path, setPath] = useState(dirname(props.start) || '~')
  const { data: listing, error } = $api.useQuery('get', '/api/fs', { params: { query: { path } } })

  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{props.mode === 'file' ? 'Choose a file' : 'Choose a folder'}</DialogTitle>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="icon"
            variant="outline"
            disabled={!listing?.parent}
            onClick={() => listing?.parent && setPath(listing.parent)}
          >
            <ArrowUp />
          </Button>
          <code className="truncate text-xs text-muted-foreground">{listing?.path}</code>
        </div>
        {error && <p className="text-sm text-destructive">Cannot open this folder.</p>}
        <div className="h-72 overflow-y-auto rounded-md border">
          {listing?.entries.map((e) => (
            <button
              key={e.path}
              type="button"
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-50"
              disabled={!e.is_dir && props.mode === 'folder'}
              onClick={() => (e.is_dir ? setPath(e.path) : props.onPick(e.path))}
            >
              {e.is_dir ? <Folder className="size-4 text-primary" /> : <File className="size-4" />}
              {e.name}
            </button>
          ))}
        </div>
        {props.mode === 'folder' && listing && <Button onClick={() => props.onPick(listing.path)}>Use this folder</Button>}
      </DialogContent>
    </Dialog>
  )
}
