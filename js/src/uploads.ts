/** A file the SDK can place on a multipart form. */
export type UploadSource =
  | Blob
  | Uint8Array
  | ArrayBuffer
  | {
      data: Blob | Uint8Array | ArrayBuffer;
      filename?: string;
      contentType?: string;
    };

function blobFromBytes(bytes: Uint8Array, contentType?: string): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return contentType ? new Blob([copy], { type: contentType }) : new Blob([copy]);
}

function isBlob(value: unknown): value is Blob {
  return typeof Blob !== "undefined" && value instanceof Blob;
}

export function appendFile(
  form: FormData,
  field: string,
  file: UploadSource,
  fallbackName: string,
): void {
  if (isBlob(file)) {
    const name =
      typeof File !== "undefined" && file instanceof File && file.name ? file.name : fallbackName;
    form.append(field, file, name);
    return;
  }
  if (file instanceof Uint8Array) {
    form.append(field, blobFromBytes(file), fallbackName);
    return;
  }
  if (file instanceof ArrayBuffer) {
    form.append(field, blobFromBytes(new Uint8Array(file)), fallbackName);
    return;
  }
  const filename = file.filename ?? fallbackName;
  const data = file.data;
  if (isBlob(data)) {
    form.append(field, data, filename);
    return;
  }
  const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
  form.append(field, blobFromBytes(bytes, file.contentType), filename);
}
