import { writeBackground, appIconPath } from "@/lib/appearance"
import * as api from "@/lib/api"

const imageExt = /\.(png|jpe?g|webp|gif|avif)$/i

const handlers: Array<(path: string) => void> = []

export function isImagePath(path: string) {
  return imageExt.test(path)
}

export function watchCoverDrop(handler: (path: string) => void) {
  handlers.push(handler)
  return () => {
    const index = handlers.lastIndexOf(handler)
    if (index >= 0) handlers.splice(index, 1)
  }
}

export function offerCoverDrop(path: string) {
  const handler = handlers.at(-1)
  if (!handler) return false
  handler(path)
  return true
}

export async function keepCover(source: string) {
  return api.keepImage(source)
}

export async function keepCoverFile(file: File) {
  const staged = await stageImageFile(file)
  return keepCover(staged)
}

export async function keepBackground(source: string) {
  const stored = await keepCover(source)
  writeBackground(stored)
  return stored
}

export async function keepBackgroundFile(file: File) {
  const staged = await stageImageFile(file)
  return keepBackground(staged)
}

export async function stageImageFile(file: File) {
  if (!file.type.startsWith("image/") && !imageExt.test(file.name)) {
    throw new Error("Use an image file.")
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.byteLength > 20 * 1024 * 1024) {
    throw new Error("The image is larger than 20 MB.")
  }
  if (!api.desktop()) {
    throw new Error("Cover art is saved in the desktop app.")
  }
  return api.stageCover(bytes)
}

export async function stageAppIcon() {
  if (!api.desktop()) return appIconPath
  const image = new Image()
  image.src = appIconPath
  await image.decode()
  const canvas = document.createElement("canvas")
  canvas.width = 512
  canvas.height = 512
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("The app icon could not be saved.")
  ctx.drawImage(image, 0, 0, 512, 512)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
  if (!blob) throw new Error("The app icon could not be saved.")
  return stageImageFile(new File([blob], "orfeus.png", { type: "image/png" }))
}

export function imageFileFromList(files: FileList | File[] | null | undefined) {
  return [...(files ?? [])].find((file) => file.type.startsWith("image/") || imageExt.test(file.name)) ?? null
}

export function imageFromClipboard(data: DataTransfer | null) {
  const item = [...(data?.items ?? [])].find((entry) => entry.type.startsWith("image/"))
  return item?.getAsFile() ?? null
}
