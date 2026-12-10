// Lecture d'un ZIP dans le navigateur, sans dépendance : répertoire central, puis chaque fichier « stocké » ou
// « compressé » (deflate) décompressé par DecompressionStream. Suffit pour un dossier de photos zippé par Windows,
// macOS ou un téléphone. Pas de ZIP chiffré ni de ZIP64 (au-delà de 4 Go).

export interface ZipEntry { name: string; read: () => Promise<Blob> }

const u16 = (v: DataView, o: number) => v.getUint16(o, true)
const u32 = (v: DataView, o: number) => v.getUint32(o, true)

/** Fichiers du ZIP (les dossiers sont ignorés). Lève une erreur lisible si ce n'est pas un ZIP utilisable. */
export function readZip(buf: ArrayBuffer): ZipEntry[] {
  const view = new DataView(buf)
  let end = -1
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 22 - 65_535); i--) {
    if (u32(view, i) === 0x06054b50) { end = i; break }
  }
  if (end < 0) throw new Error('Ce fichier n’est pas un ZIP lisible.')
  const count = u16(view, end + 10)
  let p = u32(view, end + 16)
  const decoder = new TextDecoder()
  const entries: ZipEntry[] = []
  for (let n = 0; n < count; n++) {
    if (u32(view, p) !== 0x02014b50) throw new Error('ZIP abîmé (répertoire illisible).')
    const flags = u16(view, p + 8)
    const method = u16(view, p + 10)
    const size = u32(view, p + 20)
    const nameLen = u16(view, p + 28)
    const extraLen = u16(view, p + 30)
    const commentLen = u16(view, p + 32)
    const local = u32(view, p + 42)
    const name = decoder.decode(new Uint8Array(buf, p + 46, nameLen))
    p += 46 + nameLen + extraLen + commentLen
    if (name.endsWith('/')) continue
    if (flags & 1) throw new Error('ZIP protégé par un mot de passe : non pris en charge.')
    const start = local + 30 + u16(view, local + 26) + u16(view, local + 28)
    const data = new Uint8Array(buf, start, size)
    entries.push({
      name,
      read: async () => {
        if (method === 0) return new Blob([data])
        if (method !== 8) throw new Error(`${name} : compression non prise en charge.`)
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
        return await new Response(stream).blob()
      },
    })
  }
  return entries
}
