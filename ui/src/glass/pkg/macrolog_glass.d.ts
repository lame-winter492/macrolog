/* tslint:disable */
/* eslint-disable */

export class GlassLayer {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Adds glass at CSS pixels; `radius < 0` makes a capsule. Returns a handle.
     */
    add(x: number, y: number, w: number, h: number, radius: number, interactive: boolean): number;
    /**
     * The page texture was redrawn since the last frame.
     */
    contentChanged(): void;
    /**
     * The `GPUTexture` the page is drawn into each update.
     */
    contentTexture(): any;
    /**
     * Takes over `canvas` (sized in device pixels). `scale` is `devicePixelRatio`.
     */
    static create(canvas: HTMLCanvasElement, scale: number): Promise<GlassLayer>;
    /**
     * Advances `dt` seconds and draws page plus glass. Returns `true` while springs are
     * still moving, so the caller asks for another frame only then.
     */
    frame(dt: number): boolean;
    /**
     * Moves glass `id` at once, without a spring (scrolling, window resize).
     */
    place(id: number, x: number, y: number, w: number, h: number): void;
    pointerDown(x: number, y: number): boolean;
    pointerMove(x: number, y: number): void;
    pointerUp(): void;
    /**
     * The `GPUQueue` to draw the page with (the same queue the glass renders on).
     */
    queue(): any;
    /**
     * Dematerializes glass `id`; the handle is spent.
     */
    remove(id: number): void;
    /**
     * New canvas size in device pixels.
     */
    resize(width: number, height: number, scale: number): void;
    /**
     * Colour scheme and accessibility settings.
     */
    setAppearance(dark: boolean, reduce_motion: boolean, reduce_transparency: boolean, increase_contrast: boolean): void;
    /**
     * Springs glass `id` to a new frame (CSS pixels).
     */
    setFrame(id: number, x: number, y: number, w: number, h: number): void;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_glasslayer_free: (a: number, b: number) => void;
    readonly glasslayer_add: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => number;
    readonly glasslayer_contentChanged: (a: number) => void;
    readonly glasslayer_contentTexture: (a: number) => any;
    readonly glasslayer_create: (a: any, b: number) => any;
    readonly glasslayer_frame: (a: number, b: number) => number;
    readonly glasslayer_place: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly glasslayer_pointerDown: (a: number, b: number, c: number) => number;
    readonly glasslayer_pointerMove: (a: number, b: number, c: number) => void;
    readonly glasslayer_pointerUp: (a: number) => void;
    readonly glasslayer_queue: (a: number) => any;
    readonly glasslayer_remove: (a: number, b: number) => void;
    readonly glasslayer_resize: (a: number, b: number, c: number, d: number) => void;
    readonly glasslayer_setAppearance: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly glasslayer_setFrame: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly wasm_bindgen_e70b5a9e857de201___convert__closures_____invoke___js_sys_b943e90932c7039b___Function_fn_wasm_bindgen_e70b5a9e857de201___JsValue_____wasm_bindgen_e70b5a9e857de201___sys__Undefined___js_sys_b943e90932c7039b___Function_fn_wasm_bindgen_e70b5a9e857de201___JsValue_____wasm_bindgen_e70b5a9e857de201___sys__Undefined_______true_: (a: number, b: number, c: any, d: any) => void;
    readonly wasm_bindgen_e70b5a9e857de201___convert__closures_____invoke___wasm_bindgen_e70b5a9e857de201___sys__JsNullable_wgpu_ba28f4e8f208ad21___backend__webgpu__webgpu_sys__gen_GpuAdapter__GpuAdapter___core_6a51abefd5362b2___result__Result_____wasm_bindgen_e70b5a9e857de201___JsError___true_: (a: number, b: number, c: any) => [number, number];
    readonly wasm_bindgen_e70b5a9e857de201___convert__closures_____invoke___wasm_bindgen_e70b5a9e857de201___sys__JsNullable_wgpu_ba28f4e8f208ad21___backend__webgpu__webgpu_sys__gen_GpuAdapter__GpuAdapter___core_6a51abefd5362b2___result__Result_____wasm_bindgen_e70b5a9e857de201___JsError___true__16: (a: number, b: number, c: any) => [number, number];
    readonly wasm_bindgen_e70b5a9e857de201___convert__closures_____invoke___wasm_bindgen_e70b5a9e857de201___sys__JsNullable_wgpu_ba28f4e8f208ad21___backend__webgpu__webgpu_sys__gen_GpuAdapter__GpuAdapter___core_6a51abefd5362b2___result__Result_____wasm_bindgen_e70b5a9e857de201___JsError___true__17: (a: number, b: number, c: any) => [number, number];
    readonly wasm_bindgen_e70b5a9e857de201___convert__closures_____invoke___wasm_bindgen_e70b5a9e857de201___sys__JsNullable_wgpu_ba28f4e8f208ad21___backend__webgpu__webgpu_sys__gen_GpuAdapter__GpuAdapter___core_6a51abefd5362b2___result__Result_____wasm_bindgen_e70b5a9e857de201___JsError___true__18: (a: number, b: number, c: any) => [number, number];
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_destroy_closure: (a: number, b: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
