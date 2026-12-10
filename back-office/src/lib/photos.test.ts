import { describe, expect, it } from 'vitest'
import { collectPhotos, fitWithin, isPhotoName, photoKey } from './photos'
import { readZip } from './zip'

const fill = (n: number, v: number) => new Uint8Array(n).fill(v)
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Petit ZIP fait à la main : fichiers stockés ou compressés (deflate), dossiers. */
async function makeZip(files: { name: string; data: Uint8Array; deflate?: boolean }[]): Promise<ArrayBuffer> {
  const parts: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const f of files) {
    const name = new TextEncoder().encode(f.name)
    const body = f.deflate ? await deflateRaw(f.data) : f.data
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(8, f.deflate ? 8 : 0, true)
    local.setUint32(18, body.length, true)
    local.setUint32(22, f.data.length, true)
    local.setUint16(26, name.length, true)
    const central = new DataView(new ArrayBuffer(46))
    central.setUint32(0, 0x02014b50, true)
    central.setUint16(10, f.deflate ? 8 : 0, true)
    central.setUint32(20, body.length, true)
    central.setUint32(24, f.data.length, true)
    central.setUint16(28, name.length, true)
    central.setUint32(42, offset, true)
    parts.push(new Uint8Array(local.buffer), name, body)
    centrals.push(new Uint8Array(central.buffer), name)
    offset += 30 + name.length + body.length
  }
  const dirSize = centrals.reduce((n, c) => n + c.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, dirSize, true)
  end.setUint32(16, offset, true)
  return await new Blob([...parts, ...centrals, new Uint8Array(end.buffer)] as BlobPart[]).arrayBuffer()
}

describe('ZIP de photos', () => {
  const photo = fill(5000, 7)
  const zipped = makeZip([
    { name: 'photos/', data: fill(0, 0) },
    { name: 'photos/6111245001234.jpg', data: photo },
    { name: 'photos/IT0001.png', data: photo, deflate: true },
    { name: '__MACOSX/photos/._6111245001234.jpg', data: photo },
    { name: 'liste.xlsx', data: photo },
  ])

  it('lit les fichiers stockés et compressés, ignore les dossiers', async () => {
    const entries = readZip(await zipped)
    expect(entries.map((e) => e.name)).toEqual(['photos/6111245001234.jpg', 'photos/IT0001.png', '__MACOSX/photos/._6111245001234.jpg', 'liste.xlsx'])
    expect((await entries[1].read()).size).toBe(5000)
    expect(same(new Uint8Array(await (await entries[1].read()).arrayBuffer()), photo)).toBe(true)
  })

  it('photos du ZIP et fichiers seuls, à plat ; le reste est compté à part', async () => {
    const files = [new File([await zipped], 'lot.zip'), new File([photo as BlobPart], '6110000000011.webp'), new File(['x'], 'notes.txt')]
    const { photos, ignored } = await collectPhotos(files)
    expect(photos.map((p) => p.key)).toEqual(['6111245001234.jpg', 'IT0001.png', '6110000000011.webp'])
    expect(ignored).toBe(3) // fichier caché de macOS, xlsx, txt
  })

  it('refuse un fichier qui n’est pas un ZIP', () => {
    expect(() => readZip(new ArrayBuffer(100))).toThrow(/pas un ZIP/)
  })
})

describe('noms et taille des photos', () => {
  it('nom de fichier sans dossier ; images seulement, sans fichiers cachés', () => {
    expect(photoKey('a/b\\6111245001234.JPG')).toBe('6111245001234.JPG')
    expect(isPhotoName('x/IT0001.jpeg')).toBe(true)
    expect(isPhotoName('x/._IT0001.jpeg')).toBe(false)
    expect(isPhotoName('IT0001.gif')).toBe(false)
  })
  it('réduit le plus grand côté à 1 000 px, sans agrandir', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1000, height: 750 })
    expect(fitWithin(600, 900)).toEqual({ width: 600, height: 900 })
  })
})
