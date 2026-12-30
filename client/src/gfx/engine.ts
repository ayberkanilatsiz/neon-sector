import {
  ACESFilmicToneMapping, BlendMode, Color, DirectionalLight, HalfFloatType, HemisphereLight, MaterialBlending, PCFShadowMap,
  PerspectiveCamera, RenderPipeline, Scene, WebGPURenderer, type Object3D,
} from 'three/webgpu';
import { bloom as bloomPass } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import type { GfxSettings } from './quality.ts';
import { type N, emissive, float, mix, mrt, output, pass, renderOutput, screenUV, smoothstep, uniform, vec2, vec3, vec4 } from './tsl.ts';

/** Owns the renderer, the scene graph roots and the post-processing chain. */
export class Engine {
  readonly scene = new Scene();
  /** Objects here write screen-space offsets instead of colour. */
  readonly warpScene = new Scene();
  readonly camera = new PerspectiveCamera(24, 16 / 9, 1, 400);
  readonly key = new DirectionalLight(0xcfe2ff, 2.1);
  readonly fill = new HemisphereLight(0x6f93d8, 0x0a0714, 0.35);
  readonly webgpu: boolean;
  /** Post effect strengths, animated by the stage. */
  readonly fx = {
    aberration: uniform(0) as N,
    vignette: uniform(1) as N,
    exposure: uniform(1) as N,
    flash: uniform(new Color(0, 0, 0)) as N,
    bloom: uniform(0.62) as N,
    desat: uniform(0) as N,
  };
  private pipeline: RenderPipeline | null = null;
  private scenePass: N = null;
  private warpPass: N = null;
  private bloomNode: N = null;
  scale = 1;
  readonly stats = { calls: 0, triangles: 0 };
  /** Drawing buffer size, and the fraction of it the scene renders at. */
  width = 1;
  height = 1;
  pixelScale = 1;

  readonly renderer: WebGPURenderer;

  private constructor(renderer: WebGPURenderer) {
    this.renderer = renderer;
    this.webgpu = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
    this.scene.background = null;
    this.key.position.set(-14, 34, -16);
    this.key.shadow.camera.left = -25;
    this.key.shadow.camera.right = 25;
    this.key.shadow.camera.top = 18;
    this.key.shadow.camera.bottom = -18;
    this.key.shadow.camera.near = 5;
    this.key.shadow.camera.far = 70;
    this.key.shadow.bias = -0.0008;
    this.key.shadow.normalBias = 0.02;
    this.key.shadow.radius = 4;
    this.scene.add(this.key, this.key.target, this.fill);
  }

  /**
   * Builds the renderer and puts its canvas on the page, in that order. Safari never shows a
   * canvas that was already painted once before its WebGPU context existed: frames are drawn
   * but the page stays black. So the canvas joins the document only when its context is open.
   */
  static async create(forceWebGL: boolean): Promise<Engine> {
    const canvas = document.createElement('canvas');
    canvas.id = 'view';
    const renderer = new WebGPURenderer({ canvas, antialias: false, forceWebGL, powerPreference: 'high-performance' });
    await renderer.init();
    // On WebGL 2 the context is open by now. Three.js opens the WebGPU one at the first frame, which is too late.
    if ((renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) canvas.getContext('webgpu');
    document.body.prepend(canvas);
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.type = PCFShadowMap;
    renderer.info.autoReset = false;
    renderer.setClearColor(0x000000, 1);
    return new Engine(renderer);
  }

  /** (Re)build the post chain. Only called when a setting that changes its shape changes. */
  configure(s: GfxSettings): void {
    this.scenePass?.dispose?.();
    this.warpPass?.dispose?.();
    this.bloomNode?.dispose?.();
    this.pipeline?.dispose();

    const shadows = s.shadows > 0;
    this.renderer.shadowMap.enabled = shadows;
    this.key.castShadow = shadows;
    const size = s.shadows === 2 ? 2048 : 1024;
    if (this.key.shadow.mapSize.x !== size) {
      this.key.shadow.mapSize.set(size, size);
      this.key.shadow.map?.dispose();
      this.key.shadow.map = null;
    }

    const scenePass: N = pass(this.scene, this.camera, { type: HalfFloatType, samples: s.aa === 'msaa' ? 4 : 0 });
    // Emissive light goes to its own attachment, so bloom is selective by construction:
    // bright metal reflections never glow, energy does.
    const targets: N = mrt({ output, emissive: vec4(emissive, output.a) });
    targets.setBlendMode('emissive', new BlendMode(MaterialBlending));
    targets.setClearColor('emissive', 0x000000, 0);
    scenePass.setMRT(targets);
    this.scenePass = scenePass;

    const colorTex = scenePass.getTextureNode('output');
    const emissiveTex = scenePass.getTextureNode('emissive');
    this.bloomNode = bloomPass(emissiveTex, 1, 0.55, 0) as N;
    this.bloomNode.strength = this.fx.bloom;
    this.bloomNode.setResolutionScale?.(s.bloom === 2 ? 0.5 : 0.25);

    let uvw: N = screenUV;
    if (s.distortion) {
      this.warpPass = pass(this.warpScene, this.camera, { type: HalfFloatType, samples: 0, depthBuffer: false });
      uvw = uvw.add(this.warpPass.getTextureNode('output').xy);
    } else this.warpPass = null;

    const centered = screenUV.sub(0.5);
    const shift = centered.mul(this.fx.aberration.mul(0.02));
    let col: N;
    if (s.distortion) {
      const r = colorTex.sample(uvw.add(shift)).r;
      const mid = colorTex.sample(uvw);
      const b = colorTex.sample(uvw.sub(shift)).b;
      col = vec3(r, mid.g, b);
    } else col = colorTex.rgb;
    if (s.bloom > 0) col = col.add(this.bloomNode.rgb);
    const lum = col.dot(vec3(0.2126, 0.7152, 0.0722));
    col = mix(col, vec3(lum), this.fx.desat);
    const v = smoothstep(0.35, 1.05, centered.mul(vec2(1.05, 1.15)).length().mul(1.25));
    col = col.mul(float(1).sub(v.mul(0.62).mul(this.fx.vignette)));
    col = col.mul(this.fx.exposure).add(this.fx.flash);

    this.pipeline = new RenderPipeline(this.renderer);
    let out: N = vec4(col, 1);
    if (s.aa === 'fxaa') {
      this.pipeline.outputColorTransform = false;
      out = fxaa(renderOutput(out));
    }
    this.pipeline.outputNode = out;
    this.applyScale(s, this.scale);
  }

  applyScale(s: GfxSettings, dynamic: number): void {
    this.scale = dynamic;
    const k = Math.max(0.35, s.renderScale * dynamic);
    this.pixelScale = k;
    this.scenePass?.setResolutionScale(k);
    this.warpPass?.setResolutionScale(k * 0.5);
  }

  resize(w: number, h: number, dpr: number): void {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.width = w * dpr;
    this.height = h * dpr;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render(): void {
    this.pipeline?.render();
    const r = this.renderer.info.render as { drawCalls: number; triangles: number };
    this.stats.calls = r.drawCalls;
    this.stats.triangles = r.triangles;
    this.renderer.info.reset();
  }

  /** Build every pipeline up front so nothing compiles mid-fight. */
  async warmup(everything = false): Promise<void> {
    const hidden: Object3D[] = [];
    if (everything) {
      for (const root of [this.scene, this.warpScene]) {
        root.traverse((o) => {
          if (!o.visible) hidden.push(o);
        });
      }
      for (const o of hidden) o.visible = true;
    }
    await this.scenePass?.compileAsync?.(this.renderer);
    await this.warpPass?.compileAsync?.(this.renderer);
    for (const o of hidden) o.visible = false;
  }
}
