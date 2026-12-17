//! Liquid Glass for Macrolog's web UI.
//!
//! The page is laid out inside a `<canvas content="drawable">`. Every rendering update,
//! JavaScript draws the page into [`GlassLayer::content_texture`] with the HTML-in-Canvas
//! API (`GPUQueue.drawElementImageToTexture`), and liquid-rust draws real glass over it
//! onto the same canvas. The glass labels (tab names, the day summary) are ordinary DOM
//! on top of the canvas, so they stay sharp, selectable and accessible.
#![cfg(target_arch = "wasm32")]

use liquid_rust::{Frame, Glass, GlassId, Material, Rect, Renderer, Scene, Shape, Vec2};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct GlassLayer {
    surface: wgpu::Surface<'static>,
    device: wgpu::Device,
    queue: wgpu::Queue,
    config: wgpu::SurfaceConfiguration,
    view_format: wgpu::TextureFormat,
    renderer: Renderer,
    content: wgpu::Texture,
    content_changed: bool,
    scene: Scene,
    glass: Vec<Option<GlassId>>,
    scale: f32,
}

fn content_texture(device: &wgpu::Device, width: u32, height: u32) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some("page"),
        size: wgpu::Extent3d { width: width.max(1), height: height.max(1), depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8UnormSrgb,
        // drawElementImageToTexture needs the same usages as copyExternalImageToTexture.
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST | wgpu::TextureUsages::RENDER_ATTACHMENT,
        view_formats: &[],
    })
}

#[wasm_bindgen]
impl GlassLayer {
    /// Takes over `canvas` (sized in device pixels). `scale` is `devicePixelRatio`.
    pub async fn create(canvas: web_sys::HtmlCanvasElement, scale: f32) -> Result<GlassLayer, JsValue> {
        let (width, height) = (canvas.width().max(1), canvas.height().max(1));
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
        let surface = instance.create_surface(wgpu::SurfaceTarget::Canvas(canvas)).map_err(|e| e.to_string())?;
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions { compatible_surface: Some(&surface), ..Default::default() })
            .await
            .map_err(|e| e.to_string())?;
        let (device, queue) = adapter.request_device(&wgpu::DeviceDescriptor::default()).await.map_err(|e| e.to_string())?;
        let mut config = surface.get_default_config(&adapter, width, height).ok_or("canvas not supported")?;
        let view_format = config.format.add_srgb_suffix();
        config.view_formats = vec![view_format];
        config.alpha_mode = wgpu::CompositeAlphaMode::Opaque;
        surface.configure(&device, &config);
        let content = content_texture(&device, width, height);
        let mut scene = Scene::new();
        // Labels follow the colour scheme, so the glass does too instead of flipping with
        // whatever scrolls underneath.
        scene.appearance.adapt_to_content = false;
        Ok(GlassLayer {
            renderer: Renderer::new(&device, view_format),
            surface,
            device,
            queue,
            config,
            view_format,
            content,
            content_changed: true,
            scene,
            glass: Vec::new(),
            scale,
        })
    }

    /// New canvas size in device pixels.
    pub fn resize(&mut self, width: u32, height: u32, scale: f32) {
        let (width, height) = (width.max(1), height.max(1));
        if (width, height) != (self.config.width, self.config.height) {
            self.config.width = width;
            self.config.height = height;
            self.surface.configure(&self.device, &self.config);
            self.content = content_texture(&self.device, width, height);
        }
        self.scale = scale;
        self.content_changed = true;
    }

    /// The `GPUTexture` the page is drawn into each update.
    #[wasm_bindgen(js_name = contentTexture)]
    pub fn content_texture(&self) -> JsValue {
        self.content.as_webgpu().map_or(JsValue::NULL, |t| AsRef::<JsValue>::as_ref(t).clone())
    }

    /// The `GPUQueue` to draw the page with (the same queue the glass renders on).
    pub fn queue(&self) -> JsValue {
        self.queue.as_webgpu().map_or(JsValue::NULL, |q| AsRef::<JsValue>::as_ref(q).clone())
    }

    /// The page texture was redrawn since the last frame.
    #[wasm_bindgen(js_name = contentChanged)]
    pub fn content_changed(&mut self) {
        self.content_changed = true;
    }

    /// Adds glass at CSS pixels; `radius < 0` makes a capsule. Returns a handle.
    pub fn add(&mut self, x: f32, y: f32, w: f32, h: f32, radius: f32, interactive: bool) -> u32 {
        let mut glass = Glass::new(Rect::new(x, y, w, h)).material(Material::regular());
        if radius >= 0.0 {
            glass = glass.shape(Shape::Rounded(radius));
        }
        if interactive {
            glass = glass.interactive();
        }
        self.glass.push(Some(self.scene.add(glass)));
        self.glass.len() as u32 - 1
    }

    /// Springs glass `id` to a new frame (CSS pixels).
    #[wasm_bindgen(js_name = setFrame)]
    pub fn set_frame(&mut self, id: u32, x: f32, y: f32, w: f32, h: f32) {
        if let Some(Some(g)) = self.glass.get(id as usize) {
            self.scene.set_frame(*g, Rect::new(x, y, w, h));
        }
    }

    /// Moves glass `id` at once, without a spring (scrolling, window resize).
    pub fn place(&mut self, id: u32, x: f32, y: f32, w: f32, h: f32) {
        if let Some(Some(g)) = self.glass.get(id as usize) {
            self.scene.place(*g, Rect::new(x, y, w, h));
        }
    }

    /// Dematerializes glass `id`; the handle is spent.
    pub fn remove(&mut self, id: u32) {
        if let Some(slot) = self.glass.get_mut(id as usize) {
            if let Some(g) = slot.take() {
                self.scene.remove(g);
            }
        }
    }

    #[wasm_bindgen(js_name = pointerDown)]
    pub fn pointer_down(&mut self, x: f32, y: f32) -> bool {
        self.scene.pointer_down(Vec2::new(x, y)).is_some()
    }

    #[wasm_bindgen(js_name = pointerMove)]
    pub fn pointer_move(&mut self, x: f32, y: f32) {
        self.scene.pointer_move(Vec2::new(x, y));
    }

    #[wasm_bindgen(js_name = pointerUp)]
    pub fn pointer_up(&mut self) {
        self.scene.pointer_up();
    }

    /// Colour scheme and accessibility settings.
    #[wasm_bindgen(js_name = setAppearance)]
    pub fn set_appearance(&mut self, dark: bool, reduce_motion: bool, reduce_transparency: bool, increase_contrast: bool) {
        let a = &mut self.scene.appearance;
        a.dark = dark;
        a.reduce_motion = reduce_motion;
        a.reduce_transparency = reduce_transparency;
        a.increase_contrast = increase_contrast;
    }

    /// Advances `dt` seconds and draws page plus glass. Returns `true` while springs are
    /// still moving, so the caller asks for another frame only then.
    pub fn frame(&mut self, dt: f32) -> bool {
        let animating = self.scene.update(dt);
        let surface_texture = match self.surface.get_current_texture() {
            wgpu::CurrentSurfaceTexture::Success(t) | wgpu::CurrentSurfaceTexture::Suboptimal(t) => t,
            _ => return animating,
        };
        let target = surface_texture.texture.create_view(&wgpu::TextureViewDescriptor { format: Some(self.view_format), ..Default::default() });
        let content = self.content.create_view(&Default::default());
        let mut encoder = self.device.create_command_encoder(&Default::default());
        let frame = Frame {
            content: &content,
            target: &target,
            size: (self.config.width, self.config.height),
            scale: self.scale,
            content_changed: self.content_changed,
        };
        self.renderer.render(&self.device, &self.queue, &mut encoder, &frame, &self.scene);
        self.queue.submit([encoder.finish()]);
        self.queue.present(surface_texture);
        self.content_changed = false;
        animating
    }
}
