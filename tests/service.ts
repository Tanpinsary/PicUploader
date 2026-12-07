import { setTimeout as sleep } from "node:timers/promises";
import { parse } from "jsonc-parser";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const root = resolve(import.meta.dirname, "..");
export const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGNYsPEQVsQwtCQA1kWEwSU91ocAAAAASUVORK5CYII=", "base64");

async function freePort() {
  const server = createServer();
  await new Promise<void>((done, fail) => server.once("error", fail).listen(0, "127.0.0.1", done));
  const address = server.address();
  await new Promise<void>(done => server.close(() => done()));
  if (!address || typeof address === "string") throw new Error("无法分配测试端口");
  return address.port;
}

export async function service(publicBase = "") {
  const dir = await mkdtemp(join(tmpdir(), "picupload-test-"));
  const port = await freePort();
  const endpoint = "http://127.0.0.1:" + port;
  const token = crypto.randomUUID();
  const config = parse(await readFile(join(root, "worker/wrangler.jsonc"), "utf8"));
  config.main = resolve(root, "worker", config.main);
  config.vars.PUBLIC_BASE_URL = publicBase;
  delete config.$schema;
  await writeFile(join(dir, "wrangler.json"), JSON.stringify(config));
  await writeFile(join(dir, ".dev.vars"), "UPLOAD_TOKEN=" + token, { mode: 0o600 });
  const settings = join(dir, "picupload");
  await mkdir(settings);
  await writeFile(join(settings, "config.json"), JSON.stringify({ endpoint, token }), { mode: 0o600 });
  const child = spawn(join(root, "node_modules/.bin/wrangler"), [
    "dev", "--local", "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", "0",
    "--config", join(dir, "wrangler.json"), "--persist-to", join(dir, "r2"),
  ], { cwd: dir, detached: true, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" } });
  let logs = "";
  child.stdout.on("data", data => { logs += data; });
  child.stderr.on("data", data => { logs += data; });
  const exited = new Promise(resolve => child.once("exit", resolve));
  const stop = async () => {
    if (child.pid && child.exitCode === null && !child.signalCode) {
      process.kill(-child.pid, "SIGTERM");
      await exited;
    }
    await rm(dir, { recursive: true, force: true });
  };
  try {
    for (let retry = 0; retry < 150; retry++) {
      if (child.exitCode !== null || child.signalCode) break;
      const ready = await fetch(endpoint + "/api/list", { signal: AbortSignal.timeout(500) }).catch(() => null);
      if (ready?.status === 401) return { dir, endpoint, token, stop };
      await sleep(100);
    }
    throw new Error("Wrangler 启动失败\n" + logs.replaceAll(token, "[hidden]"));
  } catch (error) { await stop(); throw error; }
}
