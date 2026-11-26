import type Phaser from "phaser";

/**
 * Densidad de dibujo del mapa (SPEC 6.3). El lienzo se dibuja con `renderScale` píxeles reales por píxel CSS para que en
 * pantallas retina y móviles no lo estire el navegador (antes se veía borroso, sobre todo la letra de los letreros). Se limita
 * a 2: en un móvil de densidad 3 dibujar 9 veces más píxeles costaría mucho y apenas se nota frente a 2.
 */
export const MAX_RENDER_SCALE = 2;

/** Densidad de dibujo para un `devicePixelRatio`: entre 1 y `MAX_RENDER_SCALE`. */
export function renderScaleFor(devicePixelRatio: number | undefined): number {
  const dpr = Number.isFinite(devicePixelRatio) && (devicePixelRatio as number) > 0 ? (devicePixelRatio as number) : 1;
  return Math.min(MAX_RENDER_SCALE, Math.max(1, dpr));
}

/** Densidad con la que se creó el juego: el lienzo se muestra a `1 / renderScale` de su tamaño interno. */
export function renderScaleOf(scene: Phaser.Scene): number {
  const zoom = scene.scale.zoom;
  return zoom > 0 ? 1 / zoom : 1;
}

/** Tamaño interno del lienzo (px reales) para un contenedor de `css` px. Nunca 0: Phaser no admite un lienzo vacío. */
export function canvasSizeFor(css: { width: number; height: number }, renderScale: number): { width: number; height: number } {
  return { width: Math.max(1, Math.round(css.width * renderScale)), height: Math.max(1, Math.round(css.height * renderScale)) };
}

/**
 * Resolución con la que conviene rasterizar un texto para que cada píxel de la letra caiga en un píxel de la pantalla: el zoom
 * real de la cámara por la escala del propio texto. Con `pixelArt` las texturas se muestrean sin suavizar, así que a otra
 * resolución la letra se pixela o pierde trazos. Al menos 1 y como mucho 8 (una textura de texto mayor no aporta nada).
 */
export function textResolutionFor(cameraZoom: number, textScale = 1): number {
  const r = cameraZoom * Math.abs(textScale || 1);
  return Math.min(8, Math.max(1, Math.round(r * 100) / 100));
}
