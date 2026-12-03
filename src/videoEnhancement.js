export const ENHANCEMENT_MODES = ['original', 'sharpen', 'anime4k', 'fps60'];

export function normalizeEnhancement(value) {
  const strength = Number(value?.strength);
  return {
    mode: ENHANCEMENT_MODES.includes(value?.mode) ? value.mode : 'original',
    strength: Number.isFinite(strength) ? Math.max(0, Math.min(100, strength)) : 50,
  };
}

export function sharpenKernel(strength) {
  const amount = normalizeEnhancement({ strength }).strength / 100 * 0.7;
  return [0, -amount, 0, -amount, 1 + 4 * amount, -amount, 0, -amount, 0];
}

export function createVideoFrameUploader(video, queue, texture, width, height) {
  let bridge;
  let context;
  return {
    get usesCanvas() { return !!bridge; },
    upload() {
      if (!bridge) {
        try {
          queue.copyExternalImageToTexture({ source: video }, { texture }, [width, height]);
          return;
        } catch (error) {
          // Some HEVC decoders expose drawable frames without an importable GPU backing.
          if (error.name === 'SecurityError' || (error.name !== 'OperationError' && !/back resource/i.test(error.message || ''))) throw error;
          bridge = new OffscreenCanvas(width, height);
          context = bridge.getContext('2d', { alpha: false });
          if (!context) throw new Error('此片源暂不支持画质增强；已恢复原画，可改用锐化');
        }
      }
      context.drawImage(video, 0, 0, width, height);
      queue.copyExternalImageToTexture({ source: bridge }, { texture }, [width, height]);
    },
    dispose() {
      if (bridge) { bridge.width = 0; bridge.height = 0; }
      bridge = context = null;
    },
  };
}

const displayShader = `
struct Vertex { @builtin(position) position: vec4f, @location(0) uv: vec2f }
@vertex fn vertex(@builtin(vertex_index) index: u32) -> Vertex {
  let positions = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  let p = positions[index];
  return Vertex(vec4f(p, 0, 1), vec2f((p.x + 1) * 0.5, (1 - p.y) * 0.5));
}
@group(0) @binding(0) var imageSampler: sampler;
@group(0) @binding(1) var image: texture_2d<f32>;
@fragment fn fragment(input: Vertex) -> @location(0) vec4f {
  return vec4f(textureSample(image, imageSampler, input.uv).rgb, 1);
}`;

// Own the device so all library textures are released together on source changes.
export async function createAnime4KRenderer(video, canvas, { signal, onError }) {
  if (!navigator.gpu) throw new Error('此运行环境未开放 WebGPU；已恢复原画，可使用锐化');
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) throw new Error('视频画面尚未准备好，请稍后重新启用');
  // shortcut: limit input to 1080p to bound GPU memory; expand after device-specific profiling.
  if (width * height > 1920 * 1080) throw new Error('Anime4K 暂支持 1080p 及以下片源；已恢复原画');
  const { CNNx2M } = await import('anime4k-webgpu');
  signal.throwIfAborted();
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  signal.throwIfAborted();
  if (!adapter) throw new Error('当前显卡无法启用 WebGPU；已恢复原画，可使用锐化');
  const device = await adapter.requestDevice();
  let context;
  let uploader;
  let disposed = false;
  const report = message => { if (!disposed) onError(new Error(message)); };
  const onUncapturedError = event => {
    event.preventDefault();
    report('显卡增强运算失败；已恢复原画，可改用锐化');
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener('abort', dispose);
    device.removeEventListener('uncapturederror', onUncapturedError);
    uploader?.dispose();
    context?.unconfigure();
    canvas.width = 0;
    canvas.height = 0;
    device.destroy();
  };
  if (signal.aborted) { dispose(); signal.throwIfAborted(); }
  signal.addEventListener('abort', dispose, { once: true });
  device.lost.then(info => report(`显卡增强已停止（${info.reason}）；已恢复原画`));
  device.addEventListener('uncapturederror', onUncapturedError);
  try {
    context = canvas.getContext('webgpu');
    if (!context) throw new Error('无法创建增强画面；已恢复原画');
    device.pushErrorScope('validation');
    const input = device.createTexture({
      size: [width, height], format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    uploader = createVideoFrameUploader(video, device.queue, input, width, height);
    const anime = new CNNx2M({ device, inputTexture: input });
    const output = anime.getOutputTexture();
    canvas.width = output.width;
    canvas.height = output.height;
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });
    const module = device.createShaderModule({ code: displayShader });
    const pipeline = device.createRenderPipeline({
      layout: 'auto', vertex: { module, entryPoint: 'vertex' },
      fragment: { module, entryPoint: 'fragment', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    });
    const bindings = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }) },
        { binding: 1, resource: output.createView() },
      ],
    });
    const error = await device.popErrorScope();
    signal.throwIfAborted();
    if (error) throw new Error('当前显卡不支持 Anime4K 运算；已恢复原画');
    let lastFrameAt = -Infinity;
    let slowFrames = 0;
    let inFlightGpu = 0;
    return {
      dispose,
      async draw() {
        if (disposed || video.readyState < 2 || video.seeking) return false;
        if (video.videoWidth !== width || video.videoHeight !== height) {
          throw Object.assign(new Error('片源尺寸发生变化，正在重新准备 Anime4K'), { code: 'DIMENSION_CHANGED' });
        }
        const started = performance.now();
        if (uploader.usesCanvas && !video.paused && started - lastFrameAt < 1000 / 30) return false;
        // Drop overlapping submissions if GPU queue is already 2 frames behind instead of stalling CPU every frame.
        if (inFlightGpu >= 2) return false;
        lastFrameAt = started;
        uploader.upload();
        const encoder = device.createCommandEncoder();
        anime.pass(encoder);
        const pass = encoder.beginRenderPass({ colorAttachments: [{
          view: context.getCurrentTexture().createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store',
        }] });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bindings);
        pass.draw(3);
        pass.end();
        device.queue.submit([encoder.finish()]);
        inFlightGpu++;
        device.queue.onSubmittedWorkDone().then(() => {
          inFlightGpu = Math.max(0, inFlightGpu - 1);
          if (disposed) return;
          slowFrames = performance.now() - started > 150 ? slowFrames + 1 : 0;
          if (slowFrames >= 5) report('当前设备增强较慢；已恢复原画，可改用锐化');
        }, () => {
          inFlightGpu = Math.max(0, inFlightGpu - 1);
        });
        return !disposed;
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

const INTERP_VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = vec2((aPos.x + 1.0) * 0.5, (1.0 - aPos.y) * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const INTERP_FRAG = `
precision mediump float;
uniform sampler2D uPrev;
uniform sampler2D uCurr;
uniform float uAlpha;
uniform vec2 uTexel;
varying vec2 vUv;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec3 prev0 = texture2D(uPrev, vUv).rgb;
  vec3 curr0 = texture2D(uCurr, vUv).rgb;
  float lp = luma(prev0);
  float lc = luma(curr0);
  float diff = lc - lp;

  // Hard scene cut or extreme jump: snap to current frame to prevent ghosting.
  if (abs(diff) > 0.36 || uAlpha >= 0.995) {
    gl_FragColor = vec4(curr0, 1.0);
    return;
  }

  // Lucas-Kanade local gradient motion vector estimation over 3x3 neighborhood.
  vec2 step = uTexel * 1.5;
  float gx = (luma(texture2D(uCurr, vUv + vec2(step.x, 0.0)).rgb) - luma(texture2D(uCurr, vUv - vec2(step.x, 0.0)).rgb)
            + luma(texture2D(uPrev, vUv + vec2(step.x, 0.0)).rgb) - luma(texture2D(uPrev, vUv - vec2(step.x, 0.0)).rgb)) * 0.5;
  float gy = (luma(texture2D(uCurr, vUv + vec2(0.0, step.y)).rgb) - luma(texture2D(uCurr, vUv - vec2(0.0, step.y)).rgb)
            + luma(texture2D(uPrev, vUv + vec2(0.0, step.y)).rgb) - luma(texture2D(uPrev, vUv - vec2(0.0, step.y)).rgb)) * 0.5;

  float g2 = gx * gx + gy * gy + 0.0025;
  vec2 flow = clamp(-(diff * vec2(gx, gy)) / g2, vec2(-8.0), vec2(8.0)) * uTexel;

  // Bidirectional motion-compensated warp.
  vec3 prevWarped = texture2D(uPrev, clamp(vUv + flow * uAlpha, vec2(0.0), vec2(1.0))).rgb;
  vec3 currWarped = texture2D(uCurr, clamp(vUv - flow * (1.0 - uAlpha), vec2(0.0), vec2(1.0))).rgb;
  float warpErr = abs(luma(currWarped) - luma(prevWarped));
  float confidence = 1.0 - smoothstep(0.12, 0.32, warpErr);
  vec3 blended = mix(prevWarped, currWarped, uAlpha);
  vec3 fallback = mix(prev0, curr0, uAlpha);
  gl_FragColor = vec4(mix(fallback, blended, confidence), 1.0);
}`;

/**
 * WebGL 实时 60FPS 补帧渲染器：在相邻视频帧之间进行自适应帧间插值。
 */
export async function createFrameInterpolationRenderer(video, canvas, { signal, onError }) {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) throw new Error('视频画面尚未准备好，请稍后重新启用');
  canvas.width = width;
  canvas.height = height;
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' })
    || canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('当前环境不支持 WebGL 补帧；已恢复原画');

  let disposed = false;
  const compile = (type, src) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const msg = gl.getShaderInfoLog(shader) || '着色器编译失败';
      gl.deleteShader(shader);
      throw new Error(msg);
    }
    return shader;
  };
  const createTex = () => {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  };

  let program = null;
  let buffer = null;
  let texPrev = null;
  let texCurr = null;
  const onLost = event => {
    event.preventDefault();
    if (!disposed) onError(new Error('补帧渲染上下文已中断；已恢复原画'));
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal?.removeEventListener('abort', dispose);
    canvas.removeEventListener('webglcontextlost', onLost);
    if (texPrev) gl.deleteTexture(texPrev);
    if (texCurr) gl.deleteTexture(texCurr);
    if (buffer) gl.deleteBuffer(buffer);
    if (program) gl.deleteProgram(program);
    canvas.width = 0;
    canvas.height = 0;
  };
  if (signal?.aborted) { dispose(); signal.throwIfAborted(); }
  signal?.addEventListener('abort', dispose, { once: true });
  canvas.addEventListener('webglcontextlost', onLost);

  try {
    const vs = compile(gl.VERTEX_SHADER, INTERP_VERT);
    const fs = compile(gl.FRAGMENT_SHADER, INTERP_FRAG);
    program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('补帧管线初始化失败');
    gl.useProgram(program);

    buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const posLoc = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    texPrev = createTex();
    texCurr = createTex();
    const uPrev = gl.getUniformLocation(program, 'uPrev');
    const uCurr = gl.getUniformLocation(program, 'uCurr');
    const uAlpha = gl.getUniformLocation(program, 'uAlpha');
    const uTexel = gl.getUniformLocation(program, 'uTexel');
    gl.uniform1i(uPrev, 0);
    gl.uniform1i(uCurr, 1);
    if (uTexel) gl.uniform2f(uTexel, 1 / width, 1 / height);

    let seeded = false;
    let lastMediaTime = -1;
    let lastFrameAt = performance.now();
    let frameIntervalMs = 33.3;

    const uploadTo = tex => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    };

    const drawSync = () => {
      if (disposed || video.readyState < 2 || video.seeking) return false;
      if (video.videoWidth !== width || video.videoHeight !== height) {
        throw Object.assign(new Error('片源尺寸发生变化，正在重新准备补帧'), { code: 'DIMENSION_CHANGED' });
      }
      const now = performance.now();
      const mediaTime = video.currentTime;
      if (!seeded) {
        uploadTo(texPrev);
        uploadTo(texCurr);
        seeded = true;
        lastMediaTime = mediaTime;
        lastFrameAt = now;
      } else if (Math.abs(mediaTime - lastMediaTime) > 1e-4) {
        const dt = now - lastFrameAt;
        if (dt > 8 && dt < 120) {
          const rate = Math.max(0.25, video.playbackRate || 1);
          frameIntervalMs = frameIntervalMs * 0.7 + (dt / rate) * 0.3;
        }
        const swap = texPrev;
        texPrev = texCurr;
        texCurr = swap;
        uploadTo(texCurr);
        lastMediaTime = mediaTime;
        lastFrameAt = now;
      }
      const effectiveInterval = Math.max(12, frameIntervalMs / Math.max(0.25, video.playbackRate || 1));
      const alpha = video.paused ? 1.0 : Math.max(0, Math.min(1, (now - lastFrameAt) / effectiveInterval));
      gl.viewport(0, 0, width, height);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texPrev);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, texCurr);
      gl.uniform1f(uAlpha, alpha);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return !disposed;
    };

    return {
      dispose,
      drawSync,
      async draw() {
        return drawSync();
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
