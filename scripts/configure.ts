import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { parse } from "jsonc-parser";

const template = new URL("../worker/wrangler.jsonc", import.meta.url);
const target = new URL("../worker/wrangler.production.jsonc", import.meta.url);

async function configure() {
  if (!process.stdin.isTTY) throw new Error("请在交互式终端运行 npm run configure");
  const config = parse(await readFile(template, "utf8"));
  let previous;
  try { previous = JSON.parse(await readFile(target, "utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }

  const input = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const ask = async (label: string, fallback = "") =>
      (await input.question(label + (fallback ? " [" + fallback + "]" : "") + " > ")).trim() || fallback;

    const bucket = await ask("已有 R2 桶名", previous?.r2_buckets?.[0]?.bucket_name);
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket))
      throw new Error("R2 桶名应为 3–63 位小写字母、数字或连字符，首尾为字母或数字");
    const name = await ask("Worker 名称", previous?.name || config.name);
    if (!/^[a-z0-9_][a-z0-9_-]*$/.test(name)) throw new Error("Worker 名称仅支持小写字母、数字、下划线及连字符，开头不能是连字符");
    const domain = await ask("R2 图片域名（回车使用默认值，- 使用 Worker 外链）", previous?.vars?.PUBLIC_BASE_URL || "-");
    let base = "";
    if (domain !== "-") {
      const url = new URL(domain);
      if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
        throw new Error("请输入完整 HTTPS 根地址，例如 https://img.example.com");
      base = url.origin;
    }
    config.name = name;
    config.r2_buckets[0].bucket_name = bucket;
    config.vars.PUBLIC_BASE_URL = base;
    const temp = new URL("./.wrangler-config-" + crypto.randomUUID() + ".tmp", target);
    try {
      await writeFile(temp, JSON.stringify(config, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      await rename(temp, target);
    } finally { await rm(temp, { force: true }); }
    console.log("已保存 worker/wrangler.production.jsonc");
    console.log("Worker " + name + " → R2 " + bucket + "，外链使用 " + (base || "Worker /i/"));
  } finally { input.close(); }
}

configure().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
