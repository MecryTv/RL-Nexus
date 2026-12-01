/** Ein Bild für den Server fertig machen. Zu große werden hier verkleinert, statt abgelehnt zu werden. */

const MAX_BYTES = 1024 * 1024;
const MAX_SIDE = 1920;
const TYPES = ["image/png", "image/jpeg", "image/webp"];

const toBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
        reader.onerror = () => reject(new Error("Das Bild lässt sich nicht lesen."));
        reader.readAsDataURL(blob);
    });

async function shrink(bitmap: ImageBitmap, quality: number, side: number): Promise<Blob> {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");

    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Das Bild lässt sich nicht verkleinern."))), "image/webp", quality));
}

export async function prepareImage(file: File): Promise<{ readonly name: string; readonly data: string }> {
    const bitmap = TYPES.includes(file.type) ? await createImageBitmap(file).catch(() => null) : null;
    if (!bitmap) throw new Error("Nur PNG, JPEG und WebP gehen.");

    let blob: Blob = file;

    if (file.size > MAX_BYTES || Math.max(bitmap.width, bitmap.height) > MAX_SIDE) {
        blob = await shrink(bitmap, 0.9, MAX_SIDE);
        if (blob.size > MAX_BYTES) blob = await shrink(bitmap, 0.75, 1280);
        if (blob.size > MAX_BYTES) throw new Error("Das Bild ist auch verkleinert größer als 1 MB.");
    }

    return { name: file.name.slice(0, 60) || "Bild", data: await toBase64(blob) };
}
