import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, copyFile, mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { root } from "./service.ts";

test("deployment wizard keeps production settings local and preserves them on invalid input", async t => {
  const dir = await mkdtemp(join(tmpdir(), "picupload-configure-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const folder of ["worker", "scripts"]) await mkdir(join(dir, folder));
  for (const file of ["worker/wrangler.jsonc", "scripts/configure.ts", "package.json"])
    await copyFile(join(root, file), join(dir, file));
  for (const folder of ["worker/src", "shared"])
    await cp(join(root, folder), join(dir, folder), { recursive: true });
  await symlink(join(root, "node_modules"), join(dir, "node_modules"));
  const target = join(dir, "worker/wrangler.production.jsonc");
  function run(bucket: string, name: string, url: string) {
    const program = [
      "set timeout 5", "spawn -noecho node scripts/configure.ts",
      "foreach field {BUCKET WORKER DOMAIN} {",
      "expect {\n-re {> } {}\ntimeout {exit 2}\neof {exit 3}\n}",
      'send -- "$env($field)\\r"', "}", "expect eof", "exit [lindex [wait] 3]",
    ].join("\n");
    return spawnSync("expect", ["-c", program], { cwd: dir, timeout: 10000,
      env: { ...process.env, BUCKET: bucket, WORKER: name, DOMAIN: url } }).status;
  }
  assert.equal(run("my-images", "", ""), 0);
  const first = JSON.parse(await readFile(target, "utf8"));
  assert.deepEqual(first.r2_buckets, [{ binding: "BUCKET", bucket_name: "my-images" }]);
  assert.equal(first.vars.PUBLIC_BASE_URL, "");
  assert.equal(run("", "my-pics", "https://images.example.test"), 0);
  const saved = await readFile(target, "utf8");
  const config = JSON.parse(saved);
  assert.equal(config.name, "my-pics");
  assert.equal(config.r2_buckets[0].bucket_name, "my-images");
  assert.equal(config.vars.PUBLIC_BASE_URL, "https://images.example.test");
  const check = spawnSync("npm", ["run", "deploy", "--", "--dry-run"], { cwd: dir, encoding: "utf8" });
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /my-images/);
  assert.notEqual(run("", "", "http://images.example.test"), 0);
  assert.equal(await readFile(target, "utf8"), saved);
  assert.equal(await readFile(join(dir, "worker/wrangler.jsonc"), "utf8"),
    await readFile(join(root, "worker/wrangler.jsonc"), "utf8"));
});
