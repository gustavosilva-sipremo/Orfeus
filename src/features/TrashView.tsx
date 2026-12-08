import { Trash2 } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { Cover } from "@/components/Cover"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { artistLabel } from "@/lib/format"
import { useSectionReady } from "@/lib/section"
import { message } from "@/lib/utils"
import { useLibrary } from "@/stores/library"

type PendingAction = { kind: "restore" | "purge"; ids: string[] } | null

export function TrashView() {
  const ready = useLibrary((state) => state.ready)
  const trash = useLibrary((state) => state.trash)
  const restoreTracks = useLibrary((state) => state.restoreTracks)
  const purgeTracks = useLibrary((state) => state.purgeTracks)
  const [selected, setSelected] = useState<string[]>([])
  const [pending, setPending] = useState<PendingAction>(null)
  const [busy, setBusy] = useState(false)
  useSectionReady(ready)

  const trashIds = useMemo(() => trash.map((track) => track.id), [trash])
  const selectedSet = useMemo(() => new Set(selected), [selected])
  const trashIdSet = useMemo(() => new Set(trashIds), [trashIds])

  useEffect(() => {
    setSelected((current) => {
      const next = current.filter((id) => trashIdSet.has(id))
      return next.length === current.length ? current : next
    })
  }, [trashIdSet])

  const allSelected = trash.length > 0 && selected.length === trash.length
  const selectedTitle = selected.length === 1 ? trash.find((track) => track.id === selected[0])?.title : undefined

  function toggle(id: string) {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))
  }

  function runPending() {
    if (!pending || busy) return
    const { kind, ids } = pending
    setBusy(true)
    const action = kind === "restore" ? restoreTracks(ids) : purgeTracks(ids)
    void action
      .then(() => {
        const done = new Set(ids)
        setSelected((current) => current.filter((id) => !done.has(id)))
        setPending(null)
      })
      .catch(showError)
      .finally(() => setBusy(false))
  }

  const pendingTitle =
    pending == null
      ? ""
      : pending.kind === "restore"
        ? pending.ids.length > 1
          ? `Restore ${pending.ids.length} tracks?`
          : `Restore ${trash.find((track) => track.id === pending.ids[0])?.title ?? "this track"}?`
        : pending.ids.length === trash.length && trash.length > 1
          ? "Empty Trash?"
          : pending.ids.length > 1
            ? `Delete ${pending.ids.length} tracks permanently?`
            : `Delete ${trash.find((track) => track.id === pending.ids[0])?.title ?? "this track"}?`

  const pendingBody =
    pending?.kind === "restore"
      ? "The tracks return to the library. Playlist membership is kept when possible."
      : "The audio files are removed from the disk. This cannot be undone."

  return (
    <section className="flex h-full min-h-0 flex-col">
      <header className="flex items-start gap-2 px-4 py-3 sm:px-6 sm:py-4">
        <div className="mr-auto min-w-0">
          <h2 className="serif text-2xl sm:text-3xl">Trash</h2>
          <p className="text-base text-muted-foreground">
            {ready
              ? trash.length === 1
                ? "1 track can be restored or deleted."
                : `${trash.length} tracks can be restored or deleted.`
              : "Opening the trash…"}
          </p>
        </div>
        {ready && trash.length > 0 ? (
          <div className="flex flex-wrap justify-end gap-2">
            {selected.length > 0 ? (
              <>
                <Button variant="outline" size="sm" disabled={busy} onClick={() => setPending({ kind: "restore", ids: selected })}>
                  Restore selected
                </Button>
                <Button variant="pigment" size="sm" disabled={busy} onClick={() => setPending({ kind: "purge", ids: selected })}>
                  Delete selected
                </Button>
              </>
            ) : null}
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setPending({ kind: "restore", ids: trashIds })}>
              Restore all
            </Button>
            <Button variant="pigment" size="sm" disabled={busy} onClick={() => setPending({ kind: "purge", ids: trashIds })}>
              Empty Trash
            </Button>
          </div>
        ) : null}
      </header>
      {!ready ? null : trash.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <Trash2 className="mb-3 size-10 text-primary" />
          <h3 className="serif text-3xl">Trash is empty</h3>
          <p className="mt-2 max-w-sm text-base text-muted-foreground">Tracks you remove from a library stay here until you restore them or delete the file.</p>
        </div>
      ) : (
        <ul data-wheel-scroll="" className="min-h-0 flex-1 space-y-1 overflow-auto px-3 pt-4 pb-4 sm:px-5">
          <li className="flex items-center gap-3 px-2 pb-2">
            <input
              type="checkbox"
              className="size-5 cursor-pointer"
              checked={allSelected}
              disabled={busy}
              onChange={(event) => setSelected(event.target.checked ? trashIds : [])}
              aria-label="Select all trashed tracks"
            />
            <span className="text-sm text-muted-foreground">
              {selected.length ? `${selected.length} selected` : "Select tracks"}
              {selectedTitle ? ` · ${selectedTitle}` : ""}
            </span>
          </li>
          {trash.map((track) => (
            <li key={track.id} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-white/5">
              <input
                type="checkbox"
                className="size-5 cursor-pointer"
                checked={selectedSet.has(track.id)}
                disabled={busy}
                onChange={() => toggle(track.id)}
                aria-label={`Select ${track.title}`}
              />
              <Cover path={track.coverPath} className="size-12 rounded" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base">{track.title}</span>
                <span className="block truncate text-sm text-muted-foreground">{artistLabel(track.artist)}</span>
              </span>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => setPending({ kind: "restore", ids: [track.id] })}>
                Restore
              </Button>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => setPending({ kind: "purge", ids: [track.id] })}>
                Delete file
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={pending != null}
        title={pendingTitle}
        body={pendingBody}
        confirm={pending?.kind === "restore" ? "Restore" : pending?.ids.length === trash.length && trash.length > 1 ? "Empty Trash" : "Delete file"}
        busy={busy}
        busyLabel={pending?.kind === "restore" ? "Restoring…" : "Deleting…"}
        danger={pending?.kind !== "restore"}
        onOpenChange={(open) => {
          if (!open && !busy) setPending(null)
        }}
        onConfirm={runPending}
      />
    </section>
  )
}

function showError(error: unknown) {
  useLibrary.setState({ error: message(error) })
}
