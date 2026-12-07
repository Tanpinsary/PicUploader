#!/usr/bin/env node
import { parseArgs } from "node:util";
import { configPath, init, loadConfig } from "./config.ts";
import { api, upload } from "./upload.ts";

const help = [
  "picupload · 上传图片到 R2",
  "",
  "picupload [文件 [目标名] | 目录 [前缀]] [--raw] [--format url|md|typst] [--no-copy]",
  "picupload [--clipboard]    上传桌面剪贴板截图（macOS / Wayland / X11）",
  "picupload init             设置 Worker 地址及令牌",
  "picupload config           查看配置摘要",
  "picupload ls [前缀]        列出图片",
  "picupload rm <key>         删除指定对象",
  "",
  "无桌面也可上传文件或目录；--no-copy 仅输出结果。",
  "-m 等价于 --format md，-t 等价于 --format typst。--raw 保留原图。",
].join("\n");

async function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2), allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" }, clipboard: { type: "boolean" },
      raw: { type: "boolean" }, "no-copy": { type: "boolean" },
      markdown: { type: "boolean", short: "m" }, typst: { type: "boolean", short: "t" },
      format: { type: "string" },
    },
  });
  if (values.help) return console.log(help);
  const [command, arg] = positionals;
  if (positionals.length > 2) throw new Error("位置参数过多，请查看 --help");
  if (values.clipboard && command) throw new Error("--clipboard 不接受文件或命令");
  if (command === "init" || command === "config") {
    if (arg) throw new Error(command + " 不接受位置参数");
    if (command === "init") return init();
    const config = await loadConfig();
    return console.log([configPath, config.endpoint, "令牌已配置"].join("\n"));
  }
  const config = await loadConfig();
  if (command === "ls") {
    const query = new URLSearchParams({ prefix: arg ?? "" });
    for (;;) {
      const page = await api<{ objects: { key: string; size: number; url: string }[]; cursor: string | null }>(
        config, "/api/list?" + query);
      for (const item of page.objects) console.log([item.key, item.size, item.url].join("\t"));
      if (!page.cursor) break;
      query.set("cursor", page.cursor);
    }
    return;
  }
  if (command === "rm") {
    if (!arg) throw new Error("用法：picupload rm <key>");
    await api(config, "/api/delete?" + new URLSearchParams({ key: arg }), { method: "DELETE" });
    return console.log("已删除 " + arg);
  }
  const format = values.format ?? (values.markdown ? "md" : values.typst ? "typst" : "url");
  if (format !== "url" && format !== "md" && format !== "typst") throw new Error("format 可选 url、md、typst");
  await upload(config, command, arg, { raw: !!values.raw, copy: !values["no-copy"],
    format: format === "md" ? "markdown" : format });
}

main().catch(error => {
  console.error("picupload · " + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
