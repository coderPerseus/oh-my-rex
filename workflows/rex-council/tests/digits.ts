import { crc32, deflateSync } from 'node:zlib'

function u32(n: number) {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}

function chunk(name: string, data: Buffer) {
  const b = Buffer.concat([Buffer.from(name), data])
  return Buffer.concat([u32(data.length), b, u32(crc32(b))])
}
// Synthetic monochrome fixtures for the two-image ordering regression.

export function digit(n: 2 | 7) {
  const rows =
    n === 2
      ? ['11111', '00001', '00001', '11111', '10000', '10000', '11111']
      : ['11111', '00001', '00010', '00100', '00100', '00100', '00100']
  const pixels = Buffer.alloc(201 * 200, 255)
  for (let y = 0; y < 200; y++) {
    pixels[y * 201] = 0
    for (let x = 0; x < 200; x++)
      if (rows[Math.floor((y - 30) / 20)]?.[Math.floor((x - 50) / 20)] === '1')
        pixels[y * 201 + x + 1] = 0
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(200), u32(200), Buffer.from([8, 0, 0, 0, 0])])),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
