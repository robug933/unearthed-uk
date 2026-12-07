/**
 * Strip metadata from a JPEG without re-encoding (Workers can't run sharp). The browser already
 * re-encodes photos through a canvas, which drops EXIF; this is the server-side guarantee.
 *
 * Drops APP1–APP13 and APP15 (EXIF, XMP, IPTC, MPF, vendor data) and COM (comments), and anything after
 * the end-of-image marker. Keeps APP0 (JFIF) and APP14 (Adobe colour transform).
 */
export function stripJpegMetadata(buf: Uint8Array): Uint8Array {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('not a JPEG file');
  const keep: Uint8Array[] = [buf.subarray(0, 2)];
  let i = 2;
  for (;;) {
    if (i + 1 >= buf.length) throw new Error('JPEG ended unexpectedly');
    if (buf[i] !== 0xff) throw new Error('corrupt JPEG');
    let marker = buf[i + 1]!;
    while (marker === 0xff && i + 2 < buf.length) marker = buf[++i + 1]!; // fill bytes
    if (marker === 0xda) {
      // Start of scan: entropy-coded data until the last end-of-image marker.
      let end = buf.length;
      while (end > i + 2 && !(buf[end - 2] === 0xff && buf[end - 1] === 0xd9)) end--;
      if (end <= i + 2) throw new Error('JPEG has no end marker');
      keep.push(buf.subarray(i, end));
      break;
    }
    if (marker === 0xd9) {
      keep.push(buf.subarray(i, i + 2));
      break;
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      keep.push(buf.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (i + 3 >= buf.length) throw new Error('JPEG ended unexpectedly');
    const len = (buf[i + 2]! << 8) | buf[i + 3]!;
    if (len < 2 || i + 2 + len > buf.length) throw new Error('corrupt JPEG segment');
    const drop = (marker >= 0xe1 && marker <= 0xed) || marker === 0xef || marker === 0xfe;
    if (!drop) keep.push(buf.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  const out = new Uint8Array(keep.reduce((n, b) => n + b.length, 0));
  let o = 0;
  for (const b of keep) {
    out.set(b, o);
    o += b.length;
  }
  return out;
}
