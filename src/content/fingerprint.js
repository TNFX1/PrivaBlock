// Chromium, opt-in (Settings > Protection): what a page reads back from a canvas or an audio buffer gets a
// faint, invisible change, different on every site, so the same browser no longer gives the same
// fingerprint everywhere. Runs in the page world at document_start.
// shortcut: the change is keyed by site and day, not a per-install secret (registered scripts are files);
// switch to a secret handed over through a data attribute if a tracker starts undoing it.
(() => {
  "use strict";
  const host = location.hostname.split(".").slice(-2).join(".");
  let seed = 2166136261;
  for (const ch of host + new Date().toISOString().slice(0, 10)) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619) >>> 0;
  const rand = (i) => { let x = (seed ^ Math.imul(i + 1, 2654435761)) >>> 0; x ^= x >>> 15; x = Math.imul(x, 2246822507) >>> 0; x ^= x >>> 13; return x >>> 0; };

  // flip the lowest bit of one colour channel in about one pixel of 64
  const shake = (data) => {
    for (let i = 0; i < data.length; i += 4) {
      const r = rand(i >> 2);
      if ((r & 63) === 0) data[i + (r >>> 6) % 3] ^= 1;
    }
    return data;
  };

  const C2D = CanvasRenderingContext2D.prototype;
  const getImageData = C2D.getImageData;
  const replace = (proto, name, make) => {
    const original = proto[name];
    if (typeof original !== "function") return;
    const wrapped = make(original);
    Object.defineProperty(wrapped, "name", { value: name });
    Object.defineProperty(proto, name, { value: wrapped, writable: true, configurable: true });
  };

  replace(C2D, "getImageData", (original) => function (...args) {
    const image = original.apply(this, args);
    shake(image.data);
    return image;
  });

  // toDataURL / toBlob: export a shaken copy, never touch the page's own canvas
  const shakenCopy = (canvas) => {
    if (!canvas.width || !canvas.height) return canvas;
    const ctx = canvas.getContext && (() => { try { return canvas.getContext("2d"); } catch { return null; } })();
    if (!ctx) return canvas; // a WebGL canvas: left alone
    const copy = document.createElement("canvas");
    copy.width = canvas.width; copy.height = canvas.height;
    const image = getImageData.call(ctx, 0, 0, canvas.width, canvas.height);
    shake(image.data);
    copy.getContext("2d").putImageData(image, 0, 0);
    return copy;
  };
  for (const name of ["toDataURL", "toBlob"]) {
    replace(HTMLCanvasElement.prototype, name, (original) => function (...args) {
      try { return original.apply(shakenCopy(this), args); } catch { return original.apply(this, args); }
    });
  }

  // audio: a change far below hearing in what scripts read back
  const nudge = (array) => {
    for (let i = 0; i < array.length; i += 97) array[i] += (rand(i) / 4294967296 - 0.5) * 1e-7;
    return array;
  };
  const shaken = new WeakSet();
  replace(AudioBuffer.prototype, "getChannelData", (original) => function (...args) {
    const data = original.apply(this, args);
    if (!shaken.has(data)) { shaken.add(data); nudge(data); }
    return data;
  });
  replace(AnalyserNode.prototype, "getFloatFrequencyData", (original) => function (array) {
    original.call(this, array);
    nudge(array);
  });
})();
