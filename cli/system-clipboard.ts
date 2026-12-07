import { spawnSync } from "node:child_process";
import { closeSync, fstatSync, openSync } from "node:fs";
import { join } from "node:path";
import { extension } from "../shared/images.ts";

type Backend = "wayland" | "x11";

function linuxDesktops(): Backend[] {
  const desktops: Backend[] = [];
  if (process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === "wayland") desktops.push("wayland");
  if (process.env.DISPLAY) desktops.push("x11");
  return desktops;
}

function linuxHint(desktops: Backend[]) {
  if (!desktops.length) return "当前终端没有可用的图形会话";
  const tools = desktops.map(kind => kind === "wayland" ? "Wayland 的 wl-clipboard" : "X11 的 xclip");
  return "请检查桌面连接并安装" + tools.join(" 或 ");
}

export function readClipboardImage(work: string) {
  if (process.platform === "darwin") {
    const file = join(work, "clipboard.png");
    const script = join(import.meta.dirname, "clipboard.js");
    const read = spawnSync("/usr/bin/osascript", ["-l", "JavaScript", script, file]);
    if (read.status !== 0) throw new Error(read.stderr?.toString().trim() || "读取剪贴板失败");
    return file;
  }
  const desktops = linuxDesktops();
  for (const kind of desktops) {
    const wayland = kind === "wayland";
    const tool = wayland ? "wl-paste" : "xclip";
    const args = wayland ? ["--list-types"] : ["-selection", "clipboard", "-out", "-target", "TARGETS"];
    const list = spawnSync(tool, args, { encoding: "utf8", timeout: 3000 });
    if (list.status !== 0) continue;
    const offered = list.stdout.trim().split(/\s+/);
    const mime = offered.includes("image/png") ? "image/png" : offered.find(type => extension(type));
    if (!mime) throw new Error("剪贴板中没有支持的图片，请先复制截图或传入文件路径");
    const file = join(work, "clipboard." + extension(mime));
    const fd = openSync(file, "w", 0o600);
    try {
      const readArgs = wayland ? ["--no-newline", "--type", mime] : ["-selection", "clipboard", "-out", "-target", mime];
      const read = spawnSync(tool, readArgs, { stdio: ["ignore", fd, "ignore"], timeout: 15000 });
      if (read.status === 0 && fstatSync(fd).size > 0) return file;
    } finally { closeSync(fd); }
    throw new Error("读取剪贴板图片失败，请重新复制截图");
  }
  throw new Error(linuxHint(desktops) + "；也可以使用 picupload <文件>");
}

export function copyLinks(text: string) {
  // Clipboard owners may fork. A descendant holding a captured pipe open would block the CLI.
  const write = (tool: string, args: string[]) => spawnSync(tool, args, {
    input: text, stdio: ["pipe", "ignore", "ignore"], timeout: 5000,
  }).status === 0;
  if (process.platform === "darwin") {
    if (!write("pbcopy", [])) console.error("链接已输出，写入 macOS 剪贴板失败");
    return;
  }
  const desktops = linuxDesktops();
  for (const kind of desktops) {
    const copied = kind === "wayland"
      ? write("wl-copy", ["--type", "text/plain;charset=utf-8"])
      : write("xclip", ["-selection", "clipboard", "-in", "-target", "UTF8_STRING"]);
    if (copied) return;
  }
  console.error("链接已输出，已跳过复制。" + linuxHint(desktops));
}
