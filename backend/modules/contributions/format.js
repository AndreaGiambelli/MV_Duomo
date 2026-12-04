// What a file really is, from its first bytes: never from its name, its
// extension or the Content-Type the browser declares. Only the four formats
// Contributions accepts (docs/backend-contributions-proposal.md):
//
//   JPEG  FF D8 FF
//   PNG   89 50 4E 47 0D 0A 1A 0A
//   PDF   25 50 44 46 2D           ("%PDF-")
//   HEIC  an ISO-BMFF "ftyp" box whose brands include heic/heix/heim/heis/
//         hevc/hevx (the iPhone's photos); AVIF and other HEIF are refused
//
// Anything else (WebP, GIF, HTML, ZIP, SVG, ...) is null: refused.

const HEIC_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx"]);

const startsWith = (bytes, signature) => signature.every((b, i) => bytes[i] === b);
const ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));

export function detectFormat(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length >= 3 && startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (bytes.length >= 8 && startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (bytes.length >= 5 && startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  if (bytes.length >= 16 && ascii(bytes, 4, 8) === "ftyp") {
    // box size (big-endian), then major brand, minor version, compatible brands
    const size = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
    if (size < 16 || size > 4096 || size > bytes.length) return null;
    const brands = [ascii(bytes, 8, 12)];
    for (let i = 16; i + 4 <= size; i += 4) brands.push(ascii(bytes, i, i + 4));
    if (brands.includes("avif") || brands.includes("avis")) return null;
    if (brands.some((b) => HEIC_BRANDS.has(b))) return "image/heic";
  }
  return null;
}
