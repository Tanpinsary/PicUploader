import { spawnSync } from "node:child_process";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { png, root, service } from "./service.ts";

let app: Awaited<ReturnType<typeof service>>;
let file: string, bin: string;
const cli = process.env.PICUPLOAD_TEST_BIN || join(root, "cli/picupload.ts");
before(async () => {
  app = await service();
  file = join(app.dir, "单张 图片.png");
  await writeFile(file, png);
  bin = join(app.dir, "bin");
  await mkdir(bin);
  await symlink(process.execPath, join(bin, "node"));
  for (const tool of ["wl-copy", "pbcopy"]) await writeFile(join(bin, tool), '#!/bin/sh\n/bin/cat > "$COPY_FILE"\n', { mode: 0o755 });
  const listTypes = 'printf "%s\\n" "${TEST_TYPE:-image/png}"';
  const image = '/bin/cat "$TEST_IMAGE"';
  await writeFile(join(bin, "wl-paste"), [
    "#!/bin/sh", 'case "$*" in', '  --list-types) ' + listTypes + ";;",
    '  "--no-newline --type image/png"|"--no-newline --type image/svg+xml") ' + image + ";;",
    "  *) exit 2;;", "esac",
  ].join("\n"), { mode: 0o755 });
  await writeFile(join(bin, "xclip"), [
    "#!/bin/sh", 'case "$*" in',
    '  "-selection clipboard -out -target TARGETS") ' + listTypes + ";;",
    '  "-selection clipboard -out -target image/png") ' + image + ";;",
    '  "-selection clipboard -in -target UTF8_STRING") /bin/cat > "$COPY_FILE";;',
    "  *) exit 2;;", "esac",
  ].join("\n"), { mode: 0o755 });
}, { timeout: 30000 });
after(async () => { await app?.stop(); });

function run(args: string[], env: Record<string, string> = {}) {
  const result = spawnSync(cli, args, { cwd: app.dir, encoding: "utf8",
    env: { ...process.env, XDG_CONFIG_HOME: app.dir, PATH: bin + ":" + process.env.PATH,
      COPY_FILE: join(app.dir, "copied"), TEST_IMAGE: file, WAYLAND_DISPLAY: "test-wayland",
      DISPLAY: "", XDG_SESSION_TYPE: "", ...env } });
  if (result.error) throw result.error;
  return { out: result.stdout.trim(), err: result.stderr, code: result.status };
}

test("file upload prints a readable fallback URL and --raw preserves PNG", async () => {
  const result = run([file, "--raw", "--no-copy"]);
  assert.equal(result.code, 0);
  assert.ok(result.out.startsWith(app.endpoint + "/i/"));
  assert.ok(Buffer.from(await (await fetch(result.out)).arrayBuffer()).equals(png));
});

test("named uploads, markdown copy, listing, removal", async () => {
  const result = run([file, "blog/封面", "--raw", "-m"]);
  assert.equal(result.code, 0);
  assert.equal(result.out, "![](<" + app.endpoint + "/i/blog/%E5%B0%81%E9%9D%A2.png>)");
  assert.equal(await readFile(join(app.dir, "copied"), "utf8"), result.out);
  const list = run(["ls", "blog/"]);
  assert.equal(list.code, 0);
  assert.equal(list.out.split("\t")[0], "blog/封面.png");
  assert.equal((run(["rm", "blog/封面.png"])).code, 0);
  assert.equal((run(["ls", "blog/"])).out, "");
});

test("recursive batch, nested keys, multiline copy and per-file results", async () => {
  const dir = join(app.dir, "batch");
  await mkdir(join(dir, "sub"), { recursive: true });
  for (const relative of ["a.png", "sub/a.PNG", "ignored.txt"]) await writeFile(join(dir, relative), png);
  const result = run([dir, "trips", "--raw"]);
  assert.equal(result.code, 0);
  assert.ok(result.err.includes("成功 2，失败 0"));
  const urls = result.out.split("\n");
  assert.equal(urls.length, 2);
  assert.ok(urls.some(u => u.includes("/trips/sub/")));
  assert.equal(await readFile(join(app.dir, "copied"), "utf8"), result.out);
  for (const url of urls) assert.ok((await fetch(url)).ok);
  await writeFile(join(dir, "empty.png"), "");
  const partial = run([dir, "retry", "--raw", "--no-copy"]);
  assert.equal(partial.code, 1);
  assert.ok(partial.err.includes("成功 2，失败 1"));
  assert.equal(await readFile(join(app.dir, "copied"), "utf8"), result.out);
});

test("cwebp changes MIME, filename and actual payload", { skip: spawnSync("cwebp", ["-version"]).status !== 0 }, async () => {
  const result = run([file, "compress/photo.png", "--no-copy"]);
  assert.equal(result.code, 0);
  assert.ok(result.out.endsWith("/compress/photo.webp"));
  const read = await fetch(result.out);
  assert.equal(read.headers.get("Content-Type"), "image/webp");
  assert.equal(Buffer.from(await read.arrayBuffer()).toString("ascii", 8, 12), "WEBP");
});

test("missing cwebp retains original and prints install hint; Typst link compiles", async () => {
  const result = run([file, "typst/photo", "-t", "--no-copy"], { PATH: bin });
  assert.equal(result.code, 0);
  assert.ok(result.err.includes(process.platform === "darwin" ? "brew install webp" : "cwebp"));
  assert.equal(result.out, '#link("' + app.endpoint + '/i/typst/photo.png")[图片]');
  if (spawnSync("typst", ["--version"]).status === 0) {
    const doc = join(app.dir, "link.typ");
    await writeFile(doc, result.out);
    assert.equal(spawnSync("typst", ["compile", doc]).status, 0);
  }
});

test("interactive init writes 0600 and config redacts the token", async () => {
  const dir = join(app.dir, "init");
  const program = [
    "set timeout 8", 'spawn -noecho $env(TEST_CLI) init',
    'expect {\n-re {> } {}\ntimeout {exit 2}\neof {exit 3}\n}',
    'send -- "$env(TEST_URL)\\r"', 'expect -re {> }',
    'send -- "$env(TEST_TOKEN)\\r"', 'expect eof', 'exit [lindex [wait] 3]',
  ].join("\n");
  const proc = spawnSync("expect", ["-c", program], { encoding: "utf8", timeout: 20000,
    env: { ...process.env, XDG_CONFIG_HOME: dir, TEST_CLI: cli, TEST_URL: app.endpoint, TEST_TOKEN: app.token } });
  assert.equal(proc.status, 0);
  assert.equal((proc.stdout + proc.stderr).includes(app.token), false);
  const config = join(dir, "picupload/config.json");
  assert.equal((await stat(config)).mode & 0o777, 0o600);
  const path = run(["config"], { XDG_CONFIG_HOME: dir });
  assert.ok(path.out.includes(app.endpoint));
  assert.ok(!path.out.includes(app.token));
});

test("native AppKit clipboard extraction handles PNG and TIFF on private pasteboards", { skip: process.platform !== "darwin" }, async () => {
  const source = await readFile(join(root, "cli/clipboard.js"), "utf8");
  const probe = source + [
    "function run(args) {",
    "const board = $.NSPasteboard.pasteboardWithUniqueName;",
    "try {",
    "const data = $.NSData.dataWithContentsOfFile(args[0]);",
    "if (args[2] === 'png') board.setDataForType(data, $.NSPasteboardTypePNG);",
    "else board.setDataForType($.NSBitmapImageRep.imageRepWithData(data).TIFFRepresentation, $.NSPasteboardTypeTIFF);",
    "readImage(board, args[1]);",
    "} finally { board.releaseGlobally; }",
    "}",
  ].join("\n");
  const script = join(app.dir, "probe.js");
  await writeFile(script, probe);
  for (const type of ["png", "tiff"]) {
    const output = join(app.dir, type + ".png");
    const read = spawnSync("osascript", [ "-l", "JavaScript", script, file, output, type]);
    assert.equal(read.stderr.toString().trim(), "");
    assert.equal(read.status, 0);
    assert.deepEqual((await readFile(output)).subarray(0, 8), png.subarray(0, 8));
  }
});

test("Linux Wayland and X11 upload clipboard bytes and copy the result", { skip: process.platform !== "linux" }, async () => {
  for (const [args, desktop] of [
    [[], { WAYLAND_DISPLAY: "test-wayland", DISPLAY: ":test" }],
    [["--clipboard"], { WAYLAND_DISPLAY: "", DISPLAY: ":test" }],
  ] as const) {
    const result = run([...args, "--raw"], desktop);
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(Buffer.from(await (await fetch(result.out)).arrayBuffer()), png);
    assert.equal(await readFile(join(app.dir, "copied"), "utf8"), result.out);
  }
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>';
  const svgPath = join(app.dir, "vector.svg");
  await writeFile(svgPath, svg);
  const vector = run(["--clipboard", "--no-copy"], { TEST_TYPE: "image/svg+xml", TEST_IMAGE: svgPath });
  assert.equal(vector.code, 0, vector.err);
  const read = await fetch(vector.out);
  assert.equal(read.headers.get("content-type"), "image/svg+xml");
  assert.equal(await read.text(), svg);
  const invalid = run(["--clipboard"], { TEST_TYPE: "text/plain" });
  assert.notEqual(invalid.code, 0);
  assert.match(invalid.err, /没有支持的图片/);
});

test("Linux headless and missing-tool uploads print links successfully", { skip: process.platform !== "linux" }, async () => {
  const emptyBin = join(app.dir, "only-node");
  await mkdir(emptyBin);
  await symlink(process.execPath, join(emptyBin, "node"));
  for (const WAYLAND_DISPLAY of ["", "missing-compositor"]) {
    const env = { WAYLAND_DISPLAY, DISPLAY: "", XDG_SESSION_TYPE: "", PATH: emptyBin };
    const result = run([file, "--raw"], env);
    assert.equal(result.code, 0, result.err);
    assert.equal((await fetch(result.out)).status, 200);
    assert.match(result.err, /已跳过复制/);
    const clipboard = run(["--clipboard"], env);
    assert.notEqual(clipboard.code, 0);
    assert.match(clipboard.err, WAYLAND_DISPLAY ? /wl-clipboard/ : /图形会话/);
  }
});

test("Linux falls back to X11 when Wayland tools are unavailable", { skip: process.platform !== "linux" }, async () => {
  const x11Bin = join(app.dir, "x11-only");
  await mkdir(x11Bin);
  for (const tool of ["node", "xclip"]) await symlink(join(bin, tool), join(x11Bin, tool));
  const result = run(["--clipboard", "--raw"], { PATH: x11Bin, DISPLAY: ":test" });
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(Buffer.from(await (await fetch(result.out)).arrayBuffer()), png);
  assert.equal(await readFile(join(app.dir, "copied"), "utf8"), result.out);
});
