import sharp from 'sharp';

export const maxFaviconBytes = 64 * 1024;

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const jpegSignature = Buffer.from('ffd8ff', 'hex');
const icoSignature = Buffer.from('00000100', 'hex');

sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({
  operation: [
    'VipsForeignLoadPngBuffer',
    'VipsForeignLoadJpegBuffer',
    'VipsForeignLoadGifBuffer',
    'VipsForeignLoadNsgifBuffer',
    'VipsForeignLoadWebpBuffer',
  ],
});

/** @param {Buffer} bytes @param {Buffer} signature */
function startsWith(bytes, signature) {
  return bytes.subarray(0, signature.length).equals(signature);
}

/** @param {Buffer} bytes */
function embeddedPng(bytes) {
  if (!startsWith(bytes, icoSignature) || bytes.length < 6) return null;
  const count = bytes.readUInt16LE(4);
  const directoryEnd = 6 + count * 16;
  if (!count || count > 32 || directoryEnd > bytes.length) return null;
  let largest = null;
  let pixels = 0;
  for (let entry = 6; entry < directoryEnd; entry += 16) {
    const size = bytes.readUInt32LE(entry + 8);
    const offset = bytes.readUInt32LE(entry + 12);
    if (
      bytes[entry + 3] !== 0 ||
      offset < directoryEnd ||
      offset + size > bytes.length
    )
      return null;
    const image = bytes.subarray(offset, offset + size);
    const width = bytes[entry] || 256;
    const height = bytes[entry + 1] || 256;
    const area = width * height;
    if (
      area > pixels &&
      image.length >= 24 &&
      startsWith(image, pngSignature) &&
      image.toString('ascii', 12, 16) === 'IHDR' &&
      image.readUInt32BE(16) === width &&
      image.readUInt32BE(20) === height
    ) {
      largest = image;
      pixels = area;
    }
  }
  return largest;
}

/** @param {Buffer} bytes @param {string} mimeType */
function rasterInput(bytes, mimeType) {
  switch (mimeType) {
    case 'image/png':
      return startsWith(bytes, pngSignature) ? bytes : null;
    case 'image/jpeg':
      return startsWith(bytes, jpegSignature) ? bytes : null;
    case 'image/gif': {
      const signature = bytes.toString('ascii', 0, 6);
      return signature === 'GIF87a' || signature === 'GIF89a' ? bytes : null;
    }
    case 'image/webp':
      return bytes.toString('ascii', 0, 4) === 'RIFF' &&
        bytes.toString('ascii', 8, 12) === 'WEBP'
        ? bytes
        : null;
    case 'image/vnd.microsoft.icon':
    case 'image/x-icon':
    case 'application/octet-stream':
      return embeddedPng(bytes);
    default:
      return null;
  }
}

/** @param {Buffer} bytes @param {string} mimeType */
export async function normalizeFavicon(bytes, mimeType) {
  const input = rasterInput(bytes, mimeType);
  if (!input) return null;
  try {
    const png = await sharp(input, {
      limitInputPixels: 512 * 512,
      failOn: 'warning',
    })
      .resize(64, 64, { fit: 'inside', withoutEnlargement: true })
      .png()
      .timeout({ seconds: 1 })
      .toBuffer();
    return png.length <= maxFaviconBytes ? png : null;
  } catch {
    return null;
  }
}
