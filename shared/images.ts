export const maxBytes = 10 * 1024 * 1024;
export const cacheControl = "public, max-age=31536000, immutable";

const extensions = new Map([
  ["image/png", "png"], ["image/jpeg", "jpg"], ["image/webp", "webp"],
  ["image/gif", "gif"], ["image/avif", "avif"], ["image/svg+xml", "svg"],
]);
const mimeTypes = new Map([...extensions].map(([mime, ext]) => [ext, mime]));
mimeTypes.set("jpeg", "image/jpeg");

export function extension(mime: string) { return extensions.get(mime); }
export function mimeOf(name: string) {
  const suffix = /\.([a-z0-9]+)$/i.exec(name)?.[1];
  return suffix ? mimeTypes.get(suffix.toLowerCase()) : undefined;
}
export function withoutImageExtension(name: string) {
  return mimeOf(name) ? name.slice(0, name.lastIndexOf(".")) : name;
}
