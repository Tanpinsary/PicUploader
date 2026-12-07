import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { maxBytes } from "../shared/images.ts";
import { keyPath, prefixPath } from "../worker/src/keys.ts";
import { png, service } from "./service.ts";

let app: Awaited<ReturnType<typeof service>>;
before(async () => { app = await service("https://images.example.test"); }, { timeout: 30000 });
after(async () => { await app?.stop(); });

function request(path: string, method = "GET", headers: Record<string, string> = {}, body?: BodyInit) {
  return fetch(app.endpoint + path, { method, headers: { Authorization: "Bearer " + app.token, ...headers }, body });
}
function put(headers: Record<string, string>, method = "PUT", body: BodyInit = png) {
  return request("/api/upload", method, { "Content-Type": "image/png", ...headers }, body);
}

test("key and prefix validation", () => {
  for (const bad of ["", "/a", "a//b", "a/../b", "a\\b", "./a", "%2e%2e", "a\nb", "x".repeat(1025)])
    assert.throws(() => keyPath(bad));
  assert.equal(prefixPath("中文/"), "中文/");
  assert.equal(prefixPath(""), "");
});

test("all management routes require bearer auth", async () => {
  for (const [path, method] of [["upload", "PUT"], ["upload", "POST"], ["list", "GET"], ["delete", "DELETE"]]) {
    for (const Authorization of ["", "Bearer incorrect", "Basic xxx"])
      assert.equal((await request("/api/" + path, method, { Authorization })).status, 401);
  }
});

test("automatic keys, metadata, original bytes, custom URL and ETag revalidation", async () => {
  const first = await put({ "X-Filename": "my%20pic.png" });
  assert.equal(first.status, 200);
  const result = await first.json();
  assert.match(result.key, /^\d{4}\/\d{2}\/my-pic-[\da-f-]+\.png$/);
  assert.partialDeepStrictEqual(result, { ok: true, url: "https://images.example.test/" + result.key, size: png.length, contentType: "image/png" });
  assert.notEqual((await (await put({ "X-Filename": "my%20pic.png" })).json()).key, result.key);
  const path = "/i/" + result.key;
  const image = await fetch(app.endpoint + path);
  assert.ok(Buffer.from(await image.arrayBuffer()).equals(png));
  assert.equal(image.headers.get("Content-Type"), "image/png");
  assert.ok(image.headers.get("Cache-Control").includes("immutable"));
  const etag = image.headers.get("etag")!;
  assert.match(etag, /^".+"$/);
  assert.equal((await fetch(app.endpoint + path, { headers: { "If-None-Match": etag } })).status, 304);
});

test("POST, custom names and atomic duplicate rejection", async () => {
  const headers = { "X-Name": encodeURIComponent("文章/封面"), "X-Prefix": "named" };
  const responses = await Promise.all([put(headers, "POST"), put(headers)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  const success = await responses.find(r => r.ok)!.json();
  assert.equal(success.key, "named/文章/封面.png");
  assert.ok(success.url.includes("%E6%96%87"));
});

test("unsafe paths on upload, listing, public reads and deletes", async () => {
  for (const field of ["X-Key", "X-Name", "X-Prefix"]) {
    for (const bad of ["%2Froot", "..%2Fx", "a%5Cb", "%252e%252e", "%ZZ"])
      assert.equal((await put({ [field]: bad })).status, 400);
  }
  assert.equal((await request("/api/list?prefix=/%2e%2e")).status, 400);
  assert.equal((await request("/api/delete?key=%2e%2e%2Fx", "DELETE")).status, 400);
  assert.equal((await fetch(app.endpoint + "/i/foo%2F..%2Fx")).status, 400);
});

test("MIME, length, empty body and pagination limits", async () => {
  assert.equal((await put({ "Content-Type": "text/html" })).status, 415);
  assert.equal((await put({}, "PUT", "")).status, 400);
  assert.equal((await put({}, "PUT", new Uint8Array(maxBytes + 1))).status, 413);
  for (const value of ["0", "-1", "1.5", "1001"])
    assert.equal((await request("/api/list?limit=" + value)).status, 400);
});

test("prefix and cursor pages, delete and public 404", async () => {
  const keys = ["pages/a.png", "pages/b.png"];
  for (const key of keys) assert.equal((await put({ "X-Key": key })).status, 200);
  const path = "/api/list?prefix=pages/&limit=1";
  const first = await (await request(path)).json();
  assert.deepEqual(first.objects.map((o: { key: string }) => o.key), keys.slice(0, 1));
  assert.ok(first.cursor);
  const second = await (await request(path + "&cursor=" + encodeURIComponent(first.cursor))).json();
  assert.equal(second.objects[0].key, keys[1]);
  assert.equal(second.cursor, null);
  assert.ok((await request("/api/delete?key=" + keys[1], "DELETE")).ok);
  assert.equal((await fetch(app.endpoint + "/i/" + keys[1])).status, 404);
});

test("chunked uploads enforce actual byte count and leave no oversized object", async () => {
  function chunked(key: string, parts: Uint8Array[]) {
    return new Promise<number | undefined>((resolve, reject) => {
      const req = httpRequest(app.endpoint + "/api/upload", {
        method: "PUT", headers: { Authorization: "Bearer " + app.token, "X-Key": key,
          "Content-Type": "image/png", "Transfer-Encoding": "chunked" },
      }, res => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      });
      req.on("error", reject);
      for (const part of parts) req.write(part);
      req.end();
    });
  }
  assert.equal(await chunked("chunked.png", [png.subarray(0, 7), png.subarray(7)]), 200);
  assert.equal(await chunked("oversized.png", [new Uint8Array(maxBytes), png]), 413);
  assert.equal((await fetch(app.endpoint + "/i/oversized.png")).status, 404);
});
