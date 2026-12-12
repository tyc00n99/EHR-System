"use client";

import { useEffect, useRef } from "react";

/**
 * The sign-in backdrop (Dec 12, 2026, Tycoon's "Impeccable v2" reference, matched 1:1): an 8×8
 * Bayer ordered dither over 4px cells in one full-screen triangle with raw WebGL. Two warped silk
 * ribbons fill the centre; a damped spring (normalised 0..1) follows the pointer and opens a white
 * eye ringed by an undulating crest. Warm silver dots with about 20% EVVora lavender. No libraries.
 *
 * Calm on purpose: with no pointer for 4.2 s the spring drifts on its own, the drift slows to 0.45×
 * and narrows while a field in the card has focus, reduced motion draws one still frame, and
 * without WebGL the page is simply white.
 */

const VERT = `
attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG = `
precision highp float;

uniform vec2 uResolution;
uniform float uDpr;
uniform float uTime;
uniform vec2 uMouse;
uniform float uIntro;
uniform float uCellSize;

float bayer2(vec2 p) {
  vec2 q = mod(floor(p), 2.0);
  return (q.x * 2.0 + q.y * 3.0 - q.x * q.y * 4.0) * 0.25;
}

float bayer8(vec2 p) {
  float v = bayer2(p)
    + 0.25 * bayer2(floor(p * 0.5))
    + 0.0625 * bayer2(floor(p * 0.25));
  return (v * 64.0 + 0.5) / 64.0;
}

void main() {
  float stepPx = max(1.0, uCellSize * uDpr);
  vec2 cell = floor(gl_FragCoord.xy / stepPx);
  vec2 cellCenterPx = (cell + 0.5) * stepPx;

  vec2 mousePx = vec2(uMouse.x * uResolution.x, (1.0 - uMouse.y) * uResolution.y);
  float minDim = min(uResolution.x, uResolution.y);

  vec2 st = (cellCenterPx - 0.5 * uResolution) / minDim;
  vec2 mst = (mousePx - 0.5 * uResolution) / minDim;

  vec2 toMouse = st - mst;
  float mouseDistLogical = length(cellCenterPx - mousePx) / uDpr;
  float cursorRipple = exp(-pow(mouseDistLogical / 240.0, 2.0));
  float angle = atan(toMouse.y, toMouse.x);

  float t = uTime * 0.22;
  vec2 q = st * 2.05 + toMouse * (-0.18 * cursorRipple);
  q += 0.34 * vec2(sin(q.y * 1.9 + t * 1.15), cos(q.x * 1.7 - t * 0.92));
  q += 0.20 * vec2(cos(q.x * 2.8 - q.y * 1.5 + t * 0.72), sin(q.y * 2.4 + q.x * 1.3 - t * 0.86));

  float waveA = 0.5 + 0.5 * sin(q.x * 2.35 + q.y * 1.45 + t * 1.05);
  float waveB = 0.5 + 0.5 * cos(q.x * 1.65 - q.y * 2.55 - t * 0.88);
  float ribbonA = smoothstep(0.32, 0.88, waveA);
  float ribbonB = smoothstep(0.36, 0.90, waveB);

  float ringWave = 256.0 + sin(angle * 2.0 + uTime * 0.8) * 32.0 + cos(angle * 3.0 - uTime * 0.6) * 20.0;
  float ringCrest = exp(-pow((mouseDistLogical - ringWave) / 138.0, 2.0));
  float innerEye = smoothstep(78.0, 150.0, mouseDistLogical);

  float centerDistLogical = length(cellCenterPx - 0.5 * uResolution) / uDpr;
  float ambientMask = 0.24 * smoothstep(690.0, 220.0, centerDistLogical);

  float density = clamp(
    (ringCrest * 0.40 * innerEye + ambientMask * (0.36 * ribbonA + 0.36 * ribbonB)) * uIntro,
    0.0,
    0.38
  );

  float threshold = bayer8(cell);
  float dotOn = step(threshold, density);

  // Monochrome Warm-Silver (#8F8B96 -> #C6C3CC) + ~20% Hint of EVVora Lavender (#9B7CF6 -> #CFC1FC)
  float rawChannel = clamp(ribbonB * 0.72 + (1.0 - ribbonA) * 0.28 + sin(angle * 2.0 + t) * 0.10, 0.0, 1.0);
  float lavenderMask = smoothstep(0.58, 0.92, rawChannel);

  float grad = smoothstep(0.38, 0.08, density);
  vec3 silver = mix(vec3(0.561, 0.545, 0.588), vec3(0.776, 0.765, 0.800), grad);
  vec3 lavender = mix(vec3(0.608, 0.486, 0.965), vec3(0.812, 0.757, 0.988), grad);
  vec3 stippleColor = mix(silver, lavender, lavenderMask);

  vec3 finalRgb = mix(vec3(1.0), stippleColor, dotOn * mix(0.45, 0.70, ringCrest));
  gl_FragColor = vec4(finalRgb, 1.0);
}
`;

const CELL_SIZE = 4.0;
const STIFFNESS = 0.055;
const DAMPING = 0.8;
const INTRO_S = 0.65;
const IDLE_S = 4.2;
const HOME = { x: 0.52, y: 0.46 };

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

export function WebglDitherBg() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

    let gl: WebGLRenderingContext | null = null;
    let uni: Record<string, WebGLUniformLocation | null> = {};
    let raf = 0;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    // Spring state, normalised 0..1 with a top-left origin.
    const pos = { ...HOME };
    const vel = { x: 0, y: 0 };
    let pointer: { x: number; y: number } | null = null;
    let idleFor = IDLE_S; // seconds since the pointer last moved; starts idle so the drift runs
    let inputFocused = false;
    let time = 0;
    let introTime = 0;
    let driftTime = 0;
    let last = performance.now();

    function init(): boolean {
      const opts: WebGLContextAttributes = { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: "low-power" };
      gl = (canvas!.getContext("webgl2", opts) as WebGLRenderingContext | null) ?? canvas!.getContext("webgl", opts);
      if (!gl) return false;
      const vs = compile(gl, gl.VERTEX_SHADER, VERT);
      const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
      if (!vs || !fs) return false;
      const prog = gl.createProgram();
      if (!prog) return false;
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
      gl.useProgram(prog);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, "aPos");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      uni = Object.fromEntries(
        ["uResolution", "uDpr", "uTime", "uMouse", "uIntro", "uCellSize"].map((n) => [n, gl!.getUniformLocation(prog, n)]),
      );
      return true;
    }

    function fallback() {
      // Pure white. A canvas that already handed out a WebGL context cannot give a 2D one,
      // so then hide it and let the white wrapper show.
      const ctx = canvas!.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, canvas!.width, canvas!.height);
      } else {
        canvas!.style.visibility = "hidden";
      }
    }

    function draw(intro: number, t: number, mx: number, my: number) {
      if (!gl) return;
      gl.viewport(0, 0, canvas!.width, canvas!.height);
      gl.uniform2f(uni.uResolution, canvas!.width, canvas!.height);
      gl.uniform1f(uni.uDpr, dpr);
      gl.uniform1f(uni.uTime, t);
      gl.uniform2f(uni.uMouse, mx, my);
      gl.uniform1f(uni.uIntro, intro);
      gl.uniform1f(uni.uCellSize, CELL_SIZE);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    const drawStill = () => draw(1, 2.4, HOME.x, HOME.y);

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas!.width = Math.max(1, Math.round(canvas!.clientWidth * dpr));
      canvas!.height = Math.max(1, Math.round(canvas!.clientHeight * dpr));
      if (reduced.matches) drawStill();
    }

    function frame(now: number) {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      time += dt;
      introTime = Math.min(INTRO_S, introTime + dt);
      idleFor += dt;
      driftTime += dt * (inputFocused ? 0.45 : 1.0);

      let tx: number;
      let ty: number;
      if (pointer && idleFor < IDLE_S) {
        tx = pointer.x;
        ty = pointer.y;
      } else {
        tx = 0.5 + Math.sin(driftTime * 0.36) * (inputFocused ? 0.13 : 0.24);
        ty = 0.48 + Math.sin(driftTime * 0.58 + 0.7) * (inputFocused ? 0.08 : 0.14);
      }

      const stepScale = Math.min(2.2, dt * 60);
      vel.x = (vel.x + (tx - pos.x) * STIFFNESS * stepScale) * Math.pow(DAMPING, stepScale);
      vel.y = (vel.y + (ty - pos.y) * STIFFNESS * stepScale) * Math.pow(DAMPING, stepScale);
      pos.x += vel.x * stepScale;
      pos.y += vel.y * stepScale;

      const intro = 1 - Math.pow(1 - Math.min(1, introTime / INTRO_S), 3);
      draw(intro, time, pos.x, pos.y);
      raf = requestAnimationFrame(frame);
    }

    function run() {
      cancelAnimationFrame(raf);
      if (!gl) return;
      if (reduced.matches) {
        drawStill();
        return;
      }
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return; // a finger is not a cursor; keep the calm drift
      const w = canvas.clientWidth || window.innerWidth;
      const h = canvas.clientHeight || window.innerHeight;
      pointer = { x: e.clientX / w, y: e.clientY / h };
      idleFor = 0;
    };
    const onLeave = () => { pointer = null; };
    const inCard = (n: EventTarget | null) => n instanceof Element && !!n.closest("[data-login-card]");
    const onFocusIn = (e: FocusEvent) => { if (inCard(e.target)) inputFocused = true; };
    const onFocusOut = (e: FocusEvent) => { if (!inCard(e.relatedTarget)) inputFocused = false; };
    const onLost = (e: Event) => { e.preventDefault(); cancelAnimationFrame(raf); gl = null; };
    const onRestored = () => { if (init()) { resize(); run(); } else fallback(); };
    const onMotion = () => run();

    const ro = new ResizeObserver(() => resize());
    ro.observe(canvas);

    if (!init()) {
      resize();
      fallback();
    } else {
      resize();
      run();
    }

    window.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    reduced.addEventListener("change", onMotion);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      reduced.removeEventListener("change", onMotion);
    };
  }, []);

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-white">
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}
