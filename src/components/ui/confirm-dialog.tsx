import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"

export function ConfirmDialog({
  open,
  title,
  body,
  confirm = "Delete",
  busy = false,
  busyLabel = "Working…",
  danger = true,
  onOpenChange,
  onConfirm,
}: {
  open: boolean
  title: string
  body: string
  confirm?: string
  busy?: boolean
  busyLabel?: string
  danger?: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{body}</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant={danger ? "pigment" : "default"} disabled={busy} onClick={onConfirm}>
            {busy ? busyLabel : confirm}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
