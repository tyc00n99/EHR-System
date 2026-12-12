"use client";

import { useEffect, useRef } from "react";

/**
 * The sign-in backdrop (Dec 12, 2026, Tycoon's "Impeccable v2" reference): an 8×8 Bayer ordered
 * dither over 4px cells, drawn in one full-screen triangle with raw WebGL. A domain-warped silk
 * field sets how dense the dots are; a damped spring follows the pointer and opens a clean white
 * eye around it with an undulating ring crest. Warm silver dots, with a hint of EVVora lavender on
 * the secondary crest. No libraries.
 *
 * Calm on purpose: the drift slows to 0.45× while any field in the card has focus, reduced motion
 * gets one still, centred frame, and without WebGL the page is simply white.
 */

const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const FRAG = `
precision highp float;
uniform vec2 uRes;      // device px
uniform vec2 uMouse;    // device px, bottom-left origin
uniform float uTime;    // seconds, already scaled by the drift speed
uniform float uCellSize;// logical px
uniform float uDpr;
uniform float uBloom;   // 0..1, eased
uniform float uAmp;     // drift amplitude of the field, 1 at rest, smaller while typing

float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
float bayer8(vec2 a) { return bayer4(0.5 * a) * 0.25 + bayer2(a); }

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0; float a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v;
}

void main() {
  float cell = uCellSize * uDpr;
  vec2 cellId = floor(gl_FragCoord.xy / cell);
  vec2 center = (cellId + 0.5) * cell;
  vec2 logical = center / uDpr;
  vec2 mouseL = uMouse / uDpr;
  vec2 resL = uRes / uDpr;

  // Domain-warped silk: two warp layers, then ribbons along the warped axis.
  vec2 p = logical / 380.0;
  float t = uTime;
  vec2 q = vec2(fbm(p + vec2(0.0, t * 0.06) * uAmp), fbm(p + vec2(5.2, 1.3) - vec2(t * 0.05, 0.0) * uAmp));
  vec2 r = vec2(fbm(p + 1.7 * q + vec2(1.7, 9.2) + t * 0.03 * uAmp), fbm(p + 1.7 * q + vec2(8.3, 2.8) - t * 0.025 * uAmp));
  float silk = fbm(p + 1.6 * r);
  float ribbon = 0.5 + 0.5 * sin((p.x * 1.4 + p.y * 0.8 + 2.4 * r.x) * 3.2 + t * 0.35 * uAmp);
  float field = mix(silk, ribbon, 0.45);

  // Cursor attractor: a clean white eye, then an undulating ring crest.
  vec2 dv = logical - mouseL;
  float d = length(dv);
  float ang = atan(dv.y, dv.x);
  float innerEye = smoothstep(78.0, 150.0, d);
  float ringR = 196.0 + 16.0 * sin(ang * 3.0 + t * 0.9) + 9.0 * sin(ang * 5.0 - t * 0.6);
  float ringCrest = exp(-pow((d - ringR) / 92.0, 2.0));
  float ringWave = 0.5 + 0.5 * cos(6.28318 * (d - t * 18.0) / 256.0);
  float reach = 1.0 - smoothstep(180.0, 0.5 * max(resL.x, resL.y), d);
  reach *= reach;

  float density = (0.04 + 0.62 * field) * (0.12 + 0.88 * reach);
  density += ringCrest * (0.18 + 0.12 * ringWave);
  density = min(density, 0.38) * innerEye * uBloom;

  float threshold = bayer8(cellId);
  float on = step(threshold, density);

  // Round dot inside the cell, so the dither reads as a dot screen rather than squares.
  float rad = 0.34 * cell;
  float inDot = 1.0 - smoothstep(rad - 0.75, rad + 0.75, length(gl_FragCoord.xy - center));
  float dotOn = on * inDot;

  // Warm silver, with a hint of lavender on the secondary harmonic crest.
  float rawChannel = 0.5 + 0.5 * sin(field * 9.0 + r.y * 4.0 + t * 0.2);
  vec3 silver = mix(vec3(0.561, 0.545, 0.588), vec3(0.776, 0.765, 0.800), field);
  vec3 lav = mix(vec3(0.608, 0.486, 0.965), vec3(0.812, 0.757, 0.988), field);
  float lavMix = smoothstep(0.58, 0.92, rawChannel) * 0.85;
  vec3 ink = mix(silver, lav, lavMix);

  float alpha = dotOn * mix(0.45, 0.70, ringCrest);
  gl_FragColor = vec4(mix(vec3(1.0), ink, alpha), 1.0);
}
`;

const STIFFNESS = 0.055;
const DAMPING = 0.8;
const BLOOM_MS = 650;

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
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
    let w = 0;
    let h = 0;

    // Spring state, in logical px with a top-left origin.
    const pos = { x: 0, y: 0 };
    const vel = { x: 0, y: 0 };
    let pointer: { x: number; y: number } | null = null;
    let focused = false;
    let clock = 0; // drift time, advanced at 1× or 0.45×
    let amp = 1;
    let last = performance.now();
    const start = last;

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
      // One triangle that covers the whole viewport.
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, "aPos");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      uni = Object.fromEntries(["uRes", "uMouse", "uTime", "uCellSize", "uDpr", "uBloom", "uAmp"].map((n) => [n, gl!.getUniformLocation(prog, n)]));
      return true;
    }

    function fallback() {
      // Pure white: the card stands on its own. A canvas that already handed out a WebGL context
      // cannot give a 2D one, so in that case hide it and let the white backdrop show.
      const ctx = canvas!.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, canvas!.width, canvas!.height);
      } else {
        canvas!.style.visibility = "hidden";
      }
    }

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas!.clientWidth;
      h = canvas!.clientHeight;
      canvas!.width = Math.max(1, Math.round(w * dpr));
      canvas!.height = Math.max(1, Math.round(h * dpr));
      if (!pointer && pos.x === 0 && pos.y === 0) {
        pos.x = w / 2;
        pos.y = h / 2;
      }
      if (reduced.matches) draw(1, w / 2, h / 2);
    }

    function draw(bloom: number, mx: number, my: number) {
      if (!gl) return;
      gl.viewport(0, 0, canvas!.width, canvas!.height);
      gl.uniform2f(uni.uRes, canvas!.width, canvas!.height);
      gl.uniform2f(uni.uMouse, mx * dpr, (h - my) * dpr);
      gl.uniform1f(uni.uTime, clock);
      gl.uniform1f(uni.uCellSize, 4.0);
      gl.uniform1f(uni.uDpr, dpr);
      gl.uniform1f(uni.uBloom, bloom);
      gl.uniform1f(uni.uAmp, amp);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function frame(now: number) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const speed = focused ? 0.45 : 1;
      clock += dt * speed;
      amp += ((focused ? 0.55 : 1) - amp) * 0.06;

      // Autonomous drift when there is no pointer (and a quieter one while typing).
      const driftR = focused ? 22 : 48;
      const target = pointer ?? { x: w / 2 + Math.cos(clock * 0.35) * driftR * 1.4, y: h / 2 + Math.sin(clock * 0.5) * driftR };
      vel.x = vel.x * DAMPING + (target.x - pos.x) * STIFFNESS;
      vel.y = vel.y * DAMPING + (target.y - pos.y) * STIFFNESS;
      pos.x += vel.x;
      pos.y += vel.y;

      const t = Math.min(1, (now - start) / BLOOM_MS);
      const bloom = 1 - Math.pow(1 - t, 3);
      draw(bloom, pos.x, pos.y);
      raf = requestAnimationFrame(frame);
    }

    function run() {
      cancelAnimationFrame(raf);
      if (!gl) return;
      if (reduced.matches) {
        clock = 0;
        amp = 1;
        draw(1, w / 2, h / 2);
        return;
      }
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return; // a finger is not a cursor; keep the calm drift
      pointer = { x: e.clientX, y: e.clientY };
    };
    const onLeave = () => { pointer = null; };
    const inCard = (n: EventTarget | null) => n instanceof Element && !!n.closest("[data-login-card]");
    const onFocusIn = (e: FocusEvent) => { if (inCard(e.target)) focused = true; };
    const onFocusOut = (e: FocusEvent) => { if (!inCard(e.relatedTarget)) focused = false; };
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
