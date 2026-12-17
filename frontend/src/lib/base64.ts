/** 分块转 base64：直接展开大 Uint8Array 会爆调用栈（大 PDF 拖拽上传即触发）。 */
export function bytesToB64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode(...bytes.subarray(i, i + CH));
  return btoa(s);
}
