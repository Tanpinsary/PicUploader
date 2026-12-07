import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

export const configPath = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "picupload", "config.json");
export type Config = { endpoint: string; token: string };

function validate(endpoint: unknown, token: unknown): Config {
  if (typeof endpoint !== "string") throw new Error("缺少 Worker 地址");
  const url = new URL(endpoint);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw new Error("请输入 HTTPS Worker 根地址，本机开发也可使用 HTTP");
  if (typeof token !== "string" || !/^[\x21-\x7e]+$/.test(token)) throw new Error("令牌须为无空格的可打印 ASCII 字符");
  return { endpoint: url.origin, token };
}

export async function loadConfig() {
  let raw: string;
  try { raw = await readFile(configPath, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("请先执行 picupload init");
    throw error;
  }
  const config = JSON.parse(raw);
  return validate(config.endpoint, config.token);
}

export async function init() {
  if (!process.stdin.isTTY) throw new Error("请在交互式终端运行 picupload init");
  let hidden = false;
  const output = new Writable({ write(chunk, _, next) {
    if (!hidden) process.stderr.write(chunk);
    next();
  } });
  const input = createInterface({ input: process.stdin, output, terminal: true });
  let config: Config;
  try {
    const endpoint = (await input.question("Worker 根地址 > ")).trim();
    process.stderr.write("上传令牌（隐藏输入）> ");
    hidden = true;
    const token = await input.question("");
    process.stderr.write("\n");
    config = validate(endpoint, token.trim());
  } finally { input.close(); }
  await mkdir(dirname(configPath), { recursive: true, mode: 0o700 });
  const temp = configPath + "." + crypto.randomUUID();
  try {
    await writeFile(temp, JSON.stringify(config, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    await rename(temp, configPath);
  } finally { await rm(temp, { force: true }); }
  console.log("已保存 " + configPath);
}
