import { cacheControl, extension, maxBytes, mimeOf } from "../../shared/images";
import { ApiError, decode, keyPath, prefixPath, uploadKey } from "./keys";

async function authorized(request: Request, token: string) {
  const supplied = /^Bearer ([^\s]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!supplied || !token) return false;
  const digest = (value: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const [a, b] = await Promise.all([digest(supplied), digest(token)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

function publicUrl(key: string, base: string, url: URL) {
  return (base || url.origin + "/i").replace(/\/+$/, "") + "/" +
    key.split("/").map(encodeURIComponent).join("/");
}

async function uploadBody(request: Request) {
  if (!request.body) throw new ApiError(400, "图片为空");
  const length = request.headers.get("Content-Length");
  if (length !== null) {
    if (!/^\d+$/.test(length) || Number(length) === 0) throw new ApiError(400, "图片长度无效");
    if (Number(length) > maxBytes) throw new ApiError(413, "图片超过 10 MiB");
    return request.body;
  }
  // R2 requires a known-length stream. Bound chunked requests before building the Blob.
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new ApiError(413, "图片超过 10 MiB");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  if (!size) throw new ApiError(400, "图片为空");
  return new Blob(chunks);
}

async function upload(request: Request, env: Env, url: URL) {
  const contentType = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const ext = extension(contentType);
  if (!ext) throw new ApiError(415, "不支持的图片 MIME 类型");
  const key = uploadKey(request.headers, ext);
  const body = await uploadBody(request);
  const object = await env.BUCKET.put(key, body, {
    onlyIf: new Headers({ "If-None-Match": "*" }),
    httpMetadata: { contentType, cacheControl },
  });
  if (!object) throw new ApiError(409, "同名对象已存在");
  const link = publicUrl(key, env.PUBLIC_BASE_URL, url);
  return Response.json({ ok: true, key, url: link, markdown: "![](<" + link + ">)",
    typst: "#link(" + JSON.stringify(link) + ")[图片]", size: object.size, contentType });
}

function imageType(obj: R2Object) {
  const stored = obj.httpMetadata?.contentType?.split(";")[0].trim().toLowerCase();
  return stored ? (extension(stored) ? stored : undefined) : mimeOf(obj.key);
}

async function list(env: Env, url: URL) {
  const params = url.searchParams;
  const limit = params.get("limit") ?? "100";
  if (!/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 1000)
    throw new ApiError(400, "limit 范围为 1–1000");
  const page = await env.BUCKET.list({ prefix: prefixPath(params.get("prefix") ?? ""),
    cursor: params.get("cursor") ?? undefined, limit: Number(limit), include: ["httpMetadata"] });
  const objects = page.objects.flatMap(obj => {
    const contentType = imageType(obj);
    return contentType ? [{ key: obj.key, size: obj.size, uploaded: obj.uploaded, contentType,
      url: publicUrl(obj.key, env.PUBLIC_BASE_URL, url) }] : [];
  });
  return Response.json({ ok: true, objects, cursor: page.truncated ? page.cursor : null });
}

async function read(env: Env, key: string, request: Request) {
  const obj = await env.BUCKET.get(key);
  const type = obj && imageType(obj);
  if (!obj || !type) throw new ApiError(404, "图片不存在");
  const headers = new Headers({ "Content-Type": type, "ETag": obj.httpEtag,
    "Cache-Control": obj.httpMetadata?.cacheControl || cacheControl,
    "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'" });
  const tags = request.headers.get("If-None-Match")?.split(",").map(t => t.trim().replace(/^W\//, ""));
  if (tags?.includes("*") || tags?.includes(obj.httpEtag)) return new Response(null, { status: 304, headers });
  headers.set("Content-Length", String(obj.size));
  return new Response(obj.body, { headers });
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      if (path.startsWith("/i/") && request.method === "GET")
        return await read(env, keyPath(decode(path.slice(3))), request);
      if (!path.startsWith("/api/")) throw new ApiError(404, "没有此路由");
      if (!(await authorized(request, env.UPLOAD_TOKEN))) throw new ApiError(401, "无效的上传令牌");
      if (path === "/api/upload" && ["PUT", "POST"].includes(request.method)) return await upload(request, env, url);
      if (path === "/api/list" && request.method === "GET") return await list(env, url);
      if (path === "/api/delete" && request.method === "DELETE") {
        const key = keyPath(url.searchParams.get("key") ?? "");
        await env.BUCKET.delete(key);
        return Response.json({ ok: true, key });
      }
      throw new ApiError(404, "没有此路由或方法");
    } catch (error) {
      if (error instanceof ApiError) return Response.json({ ok: false, error: error.message }, { status: error.status });
      console.error("PicUploader request failed", error instanceof Error ? error.name : "unknown");
      return Response.json({ ok: false, error: "存储请求失败" }, { status: 500 });
    }
  },
} satisfies ExportedHandler<Env>;
