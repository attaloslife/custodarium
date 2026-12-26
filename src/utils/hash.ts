export async function sha256Hex(
  input: Blob | Uint8Array<ArrayBufferLike> | ArrayBuffer,
): Promise<string> {
  const data = input instanceof Blob ? await input.arrayBuffer() : input;
  const digest = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}
