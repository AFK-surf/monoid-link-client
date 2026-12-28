// The page that gives out the app, for a build that has one (`android.json`).

/** All that its code says, whatever stood in the address somebody opened the page at. */
export const APP_URL = "https://monoid.link/app";

/** `site/download.html` with the app that `readAndroid` found, and with the built files (`urls` has them by name). */
export function downloadPage(html, { version, file, bytes }, urls) {
  // The local build that skips the download has no size to show.
  const size = bytes > 0 ? " · " + Math.round(bytes / 100_000) / 10 + " MB" : "";
  const page = html
    .replace(/"\/([\w.-]+\.(?:js|css|svg))"/g, (_, name) => `"${urls[name]}"`)
    .replace('"/app.apk"', `"${file}"`)
    .replace("<!-- version -->", version + size);
  const links = Array.from(page.matchAll(/\b(?:src|href)="([^"]*)"/g), ([, link]) => link);
  const others = links.filter(link => !link.startsWith("/assets/"));
  if (/<style\b|<script\b(?![^>]*\bsrc=)|\s(?:style|on\w+)\s*=/i.test(page) ||
      others.length !== 2 || others[0] !== file || others[1] !== "/") {
    throw new Error("Expected nothing inline, and only built files, the app and the chat in site/download.html");
  }
  return page;
}

/** The code for `APP_URL` as an image, drawn by the encoder that pairs devices (`link_web_qr.wasm`). */
export function appCode(wasm) {
  const text = new TextEncoder().encode(APP_URL);
  let svg;
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(wasm), { web: {
    ml_qr_read(out, length) {
      new Uint8Array(exports.memory.buffer, Number(out), Number(length)).set(text);
    },
    ml_qr_draw(pointer, size) {
      const cells = new Uint8Array(exports.memory.buffer, Number(pointer), size * size);
      const edge = size + 8; // four white modules on each side
      let dark = "";
      for (const [i, cell] of cells.entries()) if (cell) dark += `M${4 + i % size} ${4 + Math.floor(i / size)}h1v1h-1z`;
      svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${edge}" height="${edge}" viewBox="0 0 ${edge} ${edge}" shape-rendering="crispEdges">` +
        `<path fill="#fff" d="M0 0h${edge}v${edge}H0z"/><path d="${dark}"/></svg>\n`;
    },
  } });
  exports.ml_qr_encode(text.length);
  if (!svg) throw new Error("No code was drawn for " + APP_URL);
  return svg;
}
