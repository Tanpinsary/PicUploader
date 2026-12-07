import { withoutImageExtension } from "../../shared/images.ts";

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function decode(value: string) {
  try { return decodeURIComponent(value); }
  catch { throw new ApiError(400, "路径编码无效"); }
}

export function keyPath(value: string) {
  const parts = value.split("/");
  if (new TextEncoder().encode(value).length > 1024 ||
      parts.some(p => !/^[\p{L}\p{M}\p{N}._ -]+$/u.test(p) || p.trim() !== p ||
        p === "." || p.includes(".."))) throw new ApiError(400, "对象路径无效");
  return value;
}

export function prefixPath(value: string) {
  if (value) keyPath(value.replace(/\/$/, ""));
  return value;
}

export function uploadKey(headers: Headers, ext: string) {
  const field = (name: string) => {
    const value = headers.get(name);
    return value === null ? undefined : keyPath(decode(value));
  };
  const exact = field("X-Key");
  const name = field("X-Name");
  const prefix = field("X-Prefix");
  if (exact !== undefined) {
    if (prefix || name) throw new ApiError(400, "X-Key 与 X-Name / X-Prefix 不可同时使用");
    return exact;
  }
  if (name) return keyPath([prefix, withoutImageExtension(name) + "." + ext].filter(Boolean).join("/"));
  const hint = decode(headers.get("X-Filename") ?? "image");
  const stem = withoutImageExtension(hint).normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "image";
  const folder = prefix ?? new Date().toISOString().slice(0, 7).replace("-", "/");
  return keyPath(folder + "/" + stem + "-" + crypto.randomUUID().slice(0, 13) + "." + ext);
}
