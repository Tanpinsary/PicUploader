// macOS JavaScript for Automation. Cocoa also handles TIFF-only screenshots.
ObjC.import("AppKit");
function readImage(board, destination) {
  let data = board.dataForType($.NSPasteboardTypePNG);
  if (!data || !data.length) {
    const tiff = board.dataForType($.NSPasteboardTypeTIFF);
    if (!tiff || !tiff.length) throw Error("剪贴板中没有 PNG 或 TIFF 图片");
    const bitmap = $.NSBitmapImageRep.imageRepWithData(tiff);
    data = bitmap.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));
  }
  if (!data || !data.length || !data.writeToFileAtomically(destination, true))
    throw Error("无法读取剪贴板图片");
}

function run(args) {
  readImage($.NSPasteboard.generalPasteboard, args[0]);
}
