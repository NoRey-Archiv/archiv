// Polarlicht im Kopf der Startseite (WebGL), dieselbe Technik wie auf der Static-Seite, hier in Gold und Violett.
// Rechnet in reduzierter Auflösung, pausiert außerhalb des Bildes und im Hintergrund-Tab.
// Weniger Bewegung: genau ein Standbild. Ohne WebGL oder mit Software-Rendering bleibt der CSS-Verlauf.
// Ist das Gerät zu langsam, wird erst die Auflösung halbiert und dann auf ein Standbild umgeschaltet.
const VERT = "attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }";

const FRAG = `
precision mediump float;
uniform vec2 uAufl;
uniform float uZeit;
uniform vec2 uMaus;

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float rauschen(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p){
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * rauschen(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v;
}

void main(){
  vec2 uv = gl_FragCoord.xy / uAufl;
  vec2 p = uv; p.x *= uAufl.x / uAufl.y;
  float t = uZeit * 0.045;

  vec2 q = vec2(fbm(p * 1.2 + vec2(t, 0.0)), fbm(p * 1.2 + vec2(0.0, t) + 3.1));
  vec2 r = vec2(fbm(p * 1.6 + q * 1.7 + vec2(1.7, 9.2) + t * 0.6), fbm(p * 1.6 + q * 1.7 + vec2(8.3, 2.8) - t * 0.4));

  // Vorhänge: senkrechte Bänder, verwirbelt
  float band = fbm(vec2(p.x * 1.4 + r.x * 1.6 + t * 0.5, p.y * 0.28 + r.y * 0.5));
  float vorhang = smoothstep(0.38, 0.82, band);
  vorhang *= smoothstep(0.05, 0.6, uv.y) * (1.0 - smoothstep(0.82, 1.15, uv.y));
  float streifen = 0.65 + 0.35 * rauschen(vec2(p.x * 38.0 + r.x * 6.0, t * 2.0));

  vec3 gold    = vec3(0.969, 0.788, 0.282);
  vec3 bernstein = vec3(1.0, 0.58, 0.30);
  vec3 violett = vec3(0.60, 0.48, 1.0);
  vec3 farbe = mix(gold, bernstein, smoothstep(0.3, 0.8, r.x) * 0.55);
  farbe = mix(farbe, violett, smoothstep(0.45, 0.9, r.y + uv.y * 0.35) * 0.85);

  float d = distance(uv * vec2(uAufl.x / uAufl.y, 1.0), uMaus * vec2(uAufl.x / uAufl.y, 1.0));
  float licht = exp(-d * d * 5.0);

  vec3 grund = vec3(0.027, 0.035, 0.043);
  float staerke = vorhang * streifen * 0.5 + licht * 0.12;
  vec3 ergebnis = grund + farbe * staerke;

  // unten weich in den Seitenhintergrund auslaufen lassen
  ergebnis = mix(grund, ergebnis, smoothstep(0.0, 0.32, uv.y));
  // feste, kaum sichtbare Streuung gegen Farbstufen (bewegt sich nicht)
  ergebnis += (hash(gl_FragCoord.xy) - 0.5) * 0.008;
  gl_FragColor = vec4(ergebnis, 1.0);
}`;

function istSoftware(gl) {
  let name = String(gl.getParameter(gl.RENDERER) || "");
  if (/^webkit webgl$/i.test(name)) {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    if (ext) name = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || "");
  }
  return /swiftshader|llvmpipe|softpipe|basic render|software/i.test(name);
}

export function starte(canvas) {
  canvas.addEventListener("stopp", () => { canvas.dataset.aus = "1"; }, { once: true });
  const los = () => {
    if (canvas.dataset.aus) return;
    if ("requestIdleCallback" in window) requestIdleCallback(() => einrichten(canvas), { timeout: 1500 });
    else setTimeout(() => einrichten(canvas), 300);
  };
  if (document.readyState === "complete") los();
  else addEventListener("load", los, { once: true });
}

function einrichten(canvas) {
  if (canvas.dataset.aus) return;
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, powerPreference: "low-power", preserveDrawingBuffer: false, failIfMajorPerformanceCaveat: true });
  if (!gl || istSoftware(gl)) return;
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  const prog = gl.createProgram();
  const vs = gl.createShader(gl.VERTEX_SHADER), fs = gl.createShader(gl.FRAGMENT_SHADER);
  gl.shaderSource(vs, VERT); gl.shaderSource(fs, FRAG);
  gl.compileShader(vs); gl.compileShader(fs);
  gl.attachShader(prog, vs); gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  const fertig = () => {
    if (parallel && !gl.getProgramParameter(prog, parallel.COMPLETION_STATUS_KHR)) { requestAnimationFrame(fertig); return; }
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    loslegen(canvas, gl, prog);
  };
  fertig();
}

function loslegen(canvas, gl, prog) {
  if (canvas.dataset.aus) { gl.getExtension("WEBGL_lose_context")?.loseContext(); return; }
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const pos = gl.getAttribLocation(prog, "p");
  gl.enableVertexAttribArray(pos);
  gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
  const uAufl = gl.getUniformLocation(prog, "uAufl"), uZeit = gl.getUniformLocation(prog, "uZeit"), uMaus = gl.getUniformLocation(prog, "uMaus");

  const ruhig = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const maus = { x: 0.62, y: 0.58, zx: 0.62, zy: 0.58 };
  let sichtbar = true, laeuft = false, stand = false, guete = 1, aus = false;
  const start = performance.now() - 20000;
  let messStart = 0, messBilder = 0, wache = true;

  const groesse = () => {
    const faktor = Math.min(devicePixelRatio || 1, 2) * (innerWidth > 1400 ? 0.5 : 0.6) * guete;
    const b = Math.max(1, Math.round(canvas.clientWidth * faktor)), h = Math.max(1, Math.round(canvas.clientHeight * faktor));
    if (canvas.width !== b || canvas.height !== h) { canvas.width = b; canvas.height = h; gl.viewport(0, 0, b, h); }
  };
  const zeichne = (jetzt) => {
    groesse();
    maus.x += (maus.zx - maus.x) * 0.05; maus.y += (maus.zy - maus.y) * 0.05;
    gl.uniform2f(uAufl, canvas.width, canvas.height);
    gl.uniform1f(uZeit, (jetzt - start) / 1000);
    gl.uniform2f(uMaus, maus.x, maus.y);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const schleife = (jetzt) => {
    if (!sichtbar || document.hidden || stand || aus) { laeuft = false; return; }
    zeichne(jetzt);
    if (wache) {
      messBilder++;
      if (messBilder === 8) messStart = jetzt;
      if (messBilder === 48) {
        const schnitt = (jetzt - messStart) / 40;
        if (schnitt <= 40) wache = false;
        else if (guete === 1) { guete = 0.5; messBilder = 0; }
        else { stand = true; laeuft = false; return; }
      }
    }
    requestAnimationFrame(schleife);
  };
  const weiter = () => {
    if (aus) return;
    if (ruhig || stand) { zeichne(performance.now()); return; }
    if (!laeuft && sichtbar && !document.hidden) { laeuft = true; requestAnimationFrame(schleife); }
  };

  new IntersectionObserver(([e]) => { sichtbar = e.isIntersecting; weiter(); }).observe(canvas);
  document.addEventListener("visibilitychange", weiter);
  addEventListener("resize", () => (ruhig || stand) && !aus && zeichne(performance.now()));
  if (!ruhig) addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect();
    maus.zx = (e.clientX - r.left) / r.width; maus.zy = 1 - (e.clientY - r.top) / r.height;
  }, { passive: true });
  // Nach dem Öffnen des Tresors: Grafikspeicher wirklich freigeben (iPhones beenden sonst den Tab)
  canvas.addEventListener("stopp", () => {
    aus = true;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    canvas.width = canvas.height = 1;
  }, { once: true });
  canvas.classList.add("bereit");
  weiter();
}
