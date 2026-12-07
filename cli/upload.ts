import { spawnSync } from "node:child_process";
import { openAsBlob } from "node:fs";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { maxBytes, mimeOf } from "../shared/images.ts";
import { copyLinks, readClipboardImage } from "./system-clipboard.ts";
import type { Config } from "./config.ts";

export type Format = "url" | "markdown" | "typst";
type Result = Record<Format, string> & { key: string };
export async function api<T>(config: Config, path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + config.token);
  const response = await fetch(config.endpoint + path, { ...init, headers, redirect: "error" });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({})) as { error?: string };
    throw new Error("HTTP " + response.status + (detail.error ? " · " + detail.error : ""));
  }
  return await response.json() as T;
}

async function* images(dir: string): AsyncGenerator<string> {
  const entries = await readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) yield* images(file);
    else if (entry.isFile() && mimeOf(entry.name)) yield file;
  }
}

export async function upload(config: Config, input: string | undefined, target: string | undefined,
  options: { raw: boolean; copy: boolean; format: Format }) {
  const work = await mkdtemp(join(tmpdir(), "picupload-"));
  try {
    const source = input ? resolve(input) : readClipboardImage(work);
    const info = await stat(source);
    if (!info.isFile() && !info.isDirectory()) throw new Error("请输入图片文件或目录");
    const batch = info.isDirectory();
    if (batch && target?.startsWith("/")) throw new Error("目录前缀不能以 / 开头");
    const links: string[] = [];
    let failed = 0;
    let tryCompression = !options.raw;
    for await (const file of batch ? images(source) : [source]) {
      try {
        let contentType = mimeOf(file);
        if (!contentType) throw new Error("不支持的图片扩展名");
        let uploadPath = file;
        if (tryCompression && ["image/png", "image/jpeg"].includes(contentType)) {
          const output = join(work, "converted.webp");
          const convert = spawnSync("cwebp", ["-quiet", "-q", "82", file, "-o", output]);
          if (convert.status === 0) {
            uploadPath = output;
            contentType = "image/webp";
          } else if ((convert.error as NodeJS.ErrnoException)?.code === "ENOENT") {
            tryCompression = false;
            const hint = process.platform === "darwin" ? "brew install webp" : "请通过系统包管理器安装 cwebp";
            console.error("未找到 cwebp，使用原图。" + hint);
          } else console.error(basename(file) + " 压缩失败，使用原图");
        }
        const body = await openAsBlob(uploadPath);
        if (body.size > maxBytes || !body.size) throw new Error("图片为空或超过 10 MiB");
        const headers = new Headers({ "Content-Type": contentType, "X-Filename": encodeURIComponent(basename(file)) });
        const set = (field: string, value?: string) => { if (value) headers.set(field, encodeURIComponent(value)); };
        if (batch) {
          const folder = relative(source, dirname(file));
          set("X-Prefix", [target?.replace(/\/$/, ""), folder].filter(Boolean).join("/"));
        } else set("X-Name", target);
        const result = await api<Result>(config, "/api/upload", { method: "PUT", headers, body });
        links.push(result[options.format]);
        console.log(result[options.format]);
        if (batch) console.error(relative(source, file) + " → " + result.key);
      } catch (error) {
        if (!batch) throw error;
        failed++;
        console.error(relative(source, file) + " · " + (error instanceof Error ? error.message : String(error)));
      }
    }
    if (batch) console.error("成功 " + links.length + "，失败 " + failed);
    if (!links.length && !failed) throw new Error("目录中没有支持的图片");
    if (options.copy && links.length) copyLinks(links.join("\n"));
    if (failed) process.exitCode = 1;
  } finally { await rm(work, { recursive: true, force: true }); }
}
