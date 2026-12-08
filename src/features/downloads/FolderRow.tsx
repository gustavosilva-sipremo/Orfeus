import { FolderOpen } from "lucide-react"
import { Button } from "@/components/ui/button"

export function FolderRow({
  label,
  path,
  disabled,
  onChoose,
  onOpen,
}: {
  label: string
  path: string
  disabled: boolean
  onChoose: () => void
  onOpen: () => void
}) {
  return (
    <div className="space-y-1">
      <p className="text-xs tracking-[0.18em] text-muted-foreground uppercase">{label}</p>
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-sm">{path || "No folder yet"}</p>
        <Button variant="outline" size="sm" disabled={disabled} onClick={onChoose}>
          Choose
        </Button>
        <Button variant="ghost" size="sm" disabled={!path} onClick={onOpen}>
          <FolderOpen className="size-4" />
          Open
        </Button>
      </div>
    </div>
  )
}
