/**
 * Art, Breite und Höhe eines Bildes aus dem Dateikopf. Nach
 * Admin Dashboard/server/image-size.ts. Kennt PNG, JPEG und WebP; alles andere,
 * auch SVG, und abgeschnittene Köpfe ergeben null.
 */

export type ImageType = "image/png" | "image/jpeg" | "image/webp";

export interface IImageInfo {
    readonly type: ImageType;
    readonly width: number;
    readonly height: number;
}

export function imageInfo(data: Buffer): IImageInfo | null {
    const ascii = (start: number, end: number): string => data.toString("latin1", start, end);
    const info = (type: ImageType, width: number, height: number): IImageInfo | null => (width > 0 && height > 0 ? { type, width, height } : null);

    // PNG: Signatur, dann IHDR mit Breite und Höhe.
    if (data.length >= 24 && data.readUInt32BE(0) === 0x89504e47 && data.readUInt32BE(4) === 0x0d0a1a0a && ascii(12, 16) === "IHDR") return info("image/png", data.readUInt32BE(16), data.readUInt32BE(20));

    if (data.length >= 25 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") {
        const kind = ascii(12, 16);

        // Verlustbehaftet: Startcode 9D 01 2A, dann je 14 Bit.
        if (kind === "VP8 " && data.length >= 30 && data.readUIntBE(23, 3) === 0x9d012a) return info("image/webp", data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff);
        // Erweitert: je 24 Bit Breite-1 und Höhe-1.
        if (kind === "VP8X" && data.length >= 30) return info("image/webp", data.readUIntLE(24, 3) + 1, data.readUIntLE(27, 3) + 1);

        // Verlustfrei: Signatur 2F, dann je 14 Bit Breite-1 und Höhe-1.
        if (kind === "VP8L" && data[20] === 0x2f) {
            const bits = data.readUInt32LE(21);

            return info("image/webp", (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
        }

        return null;
    }

    if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;

    // JPEG: Segmente der Reihe nach bis zum ersten SOF (C0 bis CF ohne C4, C8, CC).
    for (let offset = 2; offset + 9 <= data.length; ) {
        const marker = data[offset + 1];

        if (data[offset] !== 0xff || marker === 0xd9 || marker === 0xda) return null;
        if (marker === 0xff) {
            offset++;
            continue;
        }
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
            offset += 2;
            continue;
        }
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return info("image/jpeg", data.readUInt16BE(offset + 7), data.readUInt16BE(offset + 5));

        const length = data.readUInt16BE(offset + 2);
        if (length < 2) return null;
        offset += 2 + length;
    }

    return null;
}
