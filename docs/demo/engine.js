(() => {
  "use strict";

  // Keep this manifest aligned with tools/runtime/sources.ts.
  const expected = Object.freeze({
    name: "poster.svg", width: 1600, height: 2400, path: "/download/summer/blue/original",
    sha256: "487c9a894339c6c0b5716d23da2681c0f65a42dc970f302cd1b37a5b3fffdf80",
  });

  // The exact SVG bytes served by the offline fixture in tools/web/poster.ts.
  function poster(summer, original) {
    const ink = summer ? "#073085" : "#772819";
    const sky = summer ? "#80cff3" : "#f4b665";
    const size = original ? 1600 : 320;
    return new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size * 1.5}" viewBox="0 0 400 600">
    <rect width="400" height="600" fill="${sky}"/>
    <circle cx="245" cy="242" r="112" fill="#fff4c7"/>
    <path d="M0 242 Q80 200 160 270 T400 272 V600 H0Z" fill="${ink}"/>
    <path d="M0 312 Q80 250 180 334 T400 310 V420 Q280 460 180 390 T0 391Z" fill="${summer ? "#1388cf" : "#bd6036"}"/>
    <path d="M0 366 Q72 302 180 392 T400 366" stroke="#fff4c7" stroke-width="4" fill="none"/>
    <g font-family="Georgia,serif" font-size="62" letter-spacing="-3">
      <text x="24" y="76" fill="${ink}">${summer ? "Summer" : "Winter"}</text>
      <text x="24" y="555" fill="#fff4c7">Exhibition</text>
    </g>
  </svg>`);
  }

  const original = poster(true, true);

  function route(scenario, fixed) {
    if (!fixed && scenario === "preview") return "/download/summer/blue/preview";
    if (!fixed && scenario === "winter") return "/download/winter/ochre/original";
    return expected.path;
  }

  function file(scenario, fixed) {
    const path = route(scenario, fixed);
    const data = poster(path.includes("/summer/"), path.endsWith("/original"));
    return new Blob([data], { type: "image/svg+xml" });
  }

  async function digest(data) {
    if (!window.crypto?.subtle) return null;
    try {
      const hash = await window.crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
    } catch {
      // Byte comparison still works if the browser disallows Web Crypto.
      return null;
    }
  }

  async function inspect(blob) {
    const data = new Uint8Array(await blob.arrayBuffer());
    const matches = data.length === original.length && data.every((byte, i) => byte === original[i]);
    const image = new Image();
    const url = URL.createObjectURL(blob);
    try {
      image.src = url;
      await image.decode();
      return {
        blob, name: expected.name, width: image.naturalWidth, height: image.naturalHeight,
        bytes: data.length, sha256: await digest(data), matches,
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function check(scenario, fixed, retry) {
    const requests = [];
    const saved = [];
    function attempt() {
      const status = retry && !requests.length ? 503 : 200;
      requests.push({ path: route(scenario, fixed), status });
      if (status !== 200) return;
      saved.push(file(scenario, fixed));
      if (!fixed && scenario === "duplicate" && retry) saved.push(file(scenario, fixed));
    }
    attempt();
    if (requests[0].status === 503) attempt();

    const files = await Promise.all(saved.map(inspect));
    const statuses = retry ? [503, 200] : [200];
    const pass = requests.length === statuses.length &&
      requests.every((r, i) => r.status === statuses[i] && r.path === expected.path) &&
      files.length === 1 && files[0].name === expected.name && files[0].matches &&
      files[0].width === expected.width && files[0].height === expected.height &&
      (files[0].sha256 === null || files[0].sha256 === expected.sha256);
    return { pass, requests, files };
  }

  window.posterDemo = Object.freeze({ expected, file, check });
})();
