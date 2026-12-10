// Import de photos d'articles (contrat 0.15) : fichiers nommés par code-barres ou code article, seuls ou dans un ZIP.
// Chaque photo est réduite ici (1 000 px, JPEG) avant l'envoi : léger pour le réseau du magasin, et pour BreakLine.
import { readZip } from './zip'

export const PHOTO_MAX_SIDE = 1000
const IMAGE = /\.(jpe?g|png|webp)$/i

/** Nom utilisé pour retrouver l'article : le nom du fichier sans dossier (« photos/6111245001234.jpg » → « 6111245001234.jpg »). */
export const photoKey = (path: string) => path.split(/[\\/]/).pop() ?? path

/** Fichiers ignorés : pas une image, ou fichier caché de macOS (__MACOSX, ._photo.jpg). */
export const isPhotoName = (path: string) =>
  IMAGE.test(path) && !/(^|[\\/])(__MACOSX|\.)/.test(path) && !photoKey(path).startsWith('.')

export interface PhotoSource { key: string; read: () => Promise<Blob> }

/** Photos choisies : images seules et contenu des ZIP, à plat. Les autres fichiers sont comptés à part. */
export async function collectPhotos(files: File[]): Promise<{ photos: PhotoSource[]; ignored: number }> {
  const photos: PhotoSource[] = []
  let ignored = 0
  for (const file of files) {
    if (/\.zip$/i.test(file.name)) {
      for (const entry of readZip(await file.arrayBuffer())) {
        if (isPhotoName(entry.name)) photos.push({ key: photoKey(entry.name), read: entry.read })
        else ignored++
      }
    } else if (isPhotoName(file.name)) {
      photos.push({ key: file.name, read: async () => file })
    } else {
      ignored++
    }
  }
  return { photos, ignored }
}

/** Dimensions réduites : le plus grand côté à `max` au plus, sans agrandir. */
export function fitWithin(width: number, height: number, max = PHOTO_MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}

/** Photo réduite et ré-encodée en JPEG sur fond blanc (un PNG transparent ne devient pas noir). */
export async function shrinkPhoto(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob)
  const { width, height } = fitWithin(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Navigateur incapable de réduire la photo.')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  return await new Promise<Blob>((ok, ko) => canvas.toBlob((b) => (b ? ok(b) : ko(new Error('Photo illisible.'))), 'image/jpeg', 0.85))
}
