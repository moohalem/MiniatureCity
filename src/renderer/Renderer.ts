/** Owns the WebGLRenderer, canvas sizing, render scale and WebGL context loss. */
import * as THREE from 'three';

export interface RendererCallbacks {
  onContextLost(): void;
  onContextRestored(): void;
}

export class Renderer {
  readonly webgl: THREE.WebGLRenderer;
  readonly canvas: HTMLCanvasElement;
  private maxPixelRatio = 2;
  private renderScale = 1;
  private cssW = 1;
  private cssH = 1;
  contextLost = false;

  constructor(container: HTMLElement, cb: RendererCallbacks) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'view';
    container.appendChild(this.canvas);
    let gl: THREE.WebGLRenderer;
    try {
      gl = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
        stencil: false,
      });
    } catch (e) {
      throw new Error(`WebGL 2 is not available in this browser (${e instanceof Error ? e.message : String(e)})`);
    }
    gl.outputColorSpace = THREE.SRGBColorSpace;
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = 1;
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFShadowMap;
    this.webgl = gl;

    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      cb.onContextLost();
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      cb.onContextRestored();
    });
  }

  setMaxPixelRatio(r: number): void {
    this.maxPixelRatio = r;
    this.applySize();
  }

  setRenderScale(s: number): void {
    this.renderScale = s;
    this.applySize();
  }

  get pixelRatio(): number {
    return Math.min(window.devicePixelRatio || 1, this.maxPixelRatio) * this.renderScale;
  }

  resize(cssW: number, cssH: number): void {
    this.cssW = Math.max(1, Math.floor(cssW));
    this.cssH = Math.max(1, Math.floor(cssH));
    this.applySize();
  }

  private applySize(): void {
    this.webgl.setPixelRatio(this.pixelRatio);
    this.webgl.setSize(this.cssW, this.cssH, false);
  }

  get aspect(): number {
    return this.cssW / this.cssH;
  }

  get drawingSize(): THREE.Vector2 {
    return this.webgl.getDrawingBufferSize(new THREE.Vector2());
  }

  get cssSize(): { width: number; height: number } {
    return { width: this.cssW, height: this.cssH };
  }

  dispose(): void {
    this.webgl.dispose();
    this.canvas.remove();
  }
}
