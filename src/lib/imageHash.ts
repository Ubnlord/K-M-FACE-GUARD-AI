export const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp']

export type ImageFingerprint = {
  hash: string
  width: number
  height: number
}

export async function fingerprintImage(file: File): Promise<ImageFingerprint> {
  if (!ACCEPTED_TYPES.includes(file.type)) {
    throw new Error('Choose a JPEG, PNG or WebP image.')
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error('Image must be 5 MB or smaller.')
  }
  if (!file.size) throw new Error('The selected image is empty.')

  const bitmap = await createImageBitmap(file)
  try {
    if (bitmap.width < 8 || bitmap.height < 8) {
      throw new Error('Choose an image at least 8 × 8 pixels.')
    }
    const canvas = document.createElement('canvas')
    canvas.width = 9
    canvas.height = 8
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('This browser cannot process the image.')
    context.drawImage(bitmap, 0, 0, 9, 8)
    const pixels = context.getImageData(0, 0, 9, 8).data
    const bits: number[] = []
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const left = (y * 9 + x) * 4
        const right = (y * 9 + x + 1) * 4
        const grayLeft = 0.299 * pixels[left] + 0.587 * pixels[left + 1] + 0.114 * pixels[left + 2]
        const grayRight = 0.299 * pixels[right] + 0.587 * pixels[right + 1] + 0.114 * pixels[right + 2]
        bits.push(grayLeft > grayRight ? 1 : 0)
      }
    }
    let hash = ''
    for (let i = 0; i < bits.length; i += 4) {
      hash += parseInt(bits.slice(i, i + 4).join(''), 2).toString(16)
    }
    return { hash, width: bitmap.width, height: bitmap.height }
  } finally {
    bitmap.close()
  }
}

export function hashSimilarity(a: string, b: string): number {
  if (!/^[0-9a-f]{16}$/i.test(a) || !/^[0-9a-f]{16}$/i.test(b)) return 0
  let differingBits = 0
  for (let i = 0; i < 16; i += 1) {
    let value = parseInt(a[i], 16) ^ parseInt(b[i], 16)
    while (value) {
      differingBits += value & 1
      value >>>= 1
    }
  }
  return Math.round(((64 - differingBits) / 64) * 100)
}
