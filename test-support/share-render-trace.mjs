// Track the canvas behind the displayed PNG, including when the next
// character variant renders before the browser has decoded the first.
export function traceShareArtwork() {
  const artwork = new WeakMap();
  const urls = new Map();
  const draw = CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
    if ([1080, 1440].includes(this.canvas.width) && image.src?.startsWith("data:image/svg+xml")) {
      const svg = decodeURIComponent(image.src.slice(image.src.indexOf(",") + 1));
      if (/<article class="[ps]-card skin-preview-scope/.test(svg)) {
        artwork.set(this.canvas,svg);
        window.lastShareSvg = svg;
      }
    }
    return draw.call(this,image,...args);
  };
  const encode = HTMLCanvasElement.prototype.toBlob;
  HTMLCanvasElement.prototype.toBlob = function (receive, ...args) {
    const svg = artwork.get(this);
    return encode.call(this, blob=>{
      if (blob && svg) artwork.set(blob,svg);
      receive(blob);
    }, ...args);
  };
  const create = URL.createObjectURL;
  URL.createObjectURL = function (blob) {
    const url = create.call(this,blob);
    if (artwork.has(blob)) urls.set(url,artwork.get(blob));
    return url;
  };
  const revoke = URL.revokeObjectURL;
  URL.revokeObjectURL = function (url) {
    urls.delete(url);
    return revoke.call(this,url);
  };
  Object.defineProperty(window,"shareCardSvg",{get:()=>urls.get(document.querySelector("#shareImage")?.src)});
}
