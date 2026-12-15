/**
 * Storage operations for classroom files.
 * The caller must pass a prefix derived from a successful server-side classroom authorization.
 * Never accept a storage prefix or object path from the browser.
 */
export async function createScopedSignedUpload({ storage, prefix, uploadId, safeName }) {
  const path = prefix + "/" + uploadId + "-" + safeName;
  const { data, error } = await storage.createSignedUploadUrl(path, { upsert: true });
  return { path, data, error };
}

export async function uploadScopedFile({ storage, prefix, file, safeName }) {
  const path = prefix + "/" + crypto.randomUUID() + "-" + safeName;
  const { error } = await storage.upload(path, file, {
    contentType: file.type,
    cacheControl: "3600",
    upsert: false,
  });
  return { path, error };
}

export async function listScopedFiles({ storage, prefix, limit, offset }) {
  const { data: objects, error } = await storage.list(prefix, {
    limit,
    offset,
    sortBy: { column: "created_at", order: "desc" },
  });
  if (error) return { error, files: [], nextOffset: null, hasMore: false };

  const eligible = (objects ?? []).filter((object) => object?.name && object.id !== null);
  const files = [];
  for (let index = 0; index < eligible.length; index += 8) {
    const batch = eligible.slice(index, index + 8);
    const signed = await Promise.all(batch.map(async (object) => {
      const objectPath = prefix + "/" + object.name;
      const { data, error: signedError } = await storage.createSignedUrl(objectPath, 900, { download: true });
      if (signedError || !data?.signedUrl) return null;
      return {
        name: object.name.replace(/^[0-9a-f-]{36}-/i, ""),
        size: Number(object.metadata?.size ?? 0),
        mime_type: String(object.metadata?.mimetype ?? "").trim(),
        created_at: String(object.created_at ?? "").trim(),
        signed_url: data.signedUrl,
      };
    }));
    files.push(...signed.filter(Boolean));
  }

  const hasMore = (objects ?? []).length === limit;
  return { error: null, files, nextOffset: hasMore ? offset + (objects ?? []).length : null, hasMore };
}
