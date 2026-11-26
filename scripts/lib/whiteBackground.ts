// Quita el fondo blanco de una imagen generada (JPG sin transparencia) sin tocar los blancos que pertenecen al dibujo. Lo usan las
// herramientas de integración de scripts/tools (insignia e ilustración del Parque de la Conservación); no forma parte del build.
//
// 1. Relleno por inundación desde todo el borde de la imagen: solo se vuelve transparente el blanco CONECTADO con el exterior; los
//    blancos rodeados por un contorno (un ojo, una flor, un brillo) se conservan.
// 2. Halo: unas capas de píxeles claros y grisáceos pegados a lo transparente (el resto que deja la compresión del JPG).
// 3. Franja suave (opcional): en los píxeles claros que siguen al borde, el blanco pasa a transparencia de forma gradual
//    («color a alfa» sobre blanco), para que una niebla o un resplandor que se fundían con el fondo no queden cortados en seco.
//    Solo entra en píxeles claros, así que los contornos, las hojas y los personajes no cambian.

export interface WhiteBackgroundOptions {
  /** Capas de halo claro que se retiran junto al borde (por defecto, 3). */
  fringePasses?: number;
  /** Anchura en píxeles de la franja de transición suave; 0 la desactiva (por defecto). */
  softBand?: number;
}

/** Fondo: casi blanco y casi sin color (el JPG lo deja con ruido). */
const isBackground = (r: number, g: number, b: number) => Math.min(r, g, b) >= 215 && Math.max(r, g, b) - Math.min(r, g, b) <= 40;
/** Halo: claro y grisáceo (un verde o un amarillo del dibujo tienen mucha más saturación y no entran). */
const isFringe = (r: number, g: number, b: number) => Math.min(r, g, b) >= 150 && Math.max(r, g, b) - Math.min(r, g, b) <= 60;
/** Píxel lo bastante claro para la franja suave. */
const isLight = (r: number, g: number, b: number) => Math.min(r, g, b) >= 150;

/**
 * Modifica `data` (RGBA, 4 bytes por píxel) en su sitio y devuelve el rectángulo del contenido que queda visible.
 */
export function removeWhiteBackground(data: Uint8Array, w: number, h: number, options: WhiteBackgroundOptions = {}) {
  const { fringePasses = 3, softBand = 0 } = options;
  const px = (i: number) => [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]] as const;
  const clear = new Uint8Array(w * h);
  const neighbours = (i: number) => {
    const x = i % w, y = (i - x) / w, out: number[] = [];
    if (x > 0) out.push(i - 1);
    if (x < w - 1) out.push(i + 1);
    if (y > 0) out.push(i - w);
    if (y < h - 1) out.push(i + w);
    return out;
  };

  // 1. Relleno por inundación desde todo el borde.
  const queue: number[] = [];
  const push = (i: number) => {
    if (clear[i] || !isBackground(...px(i))) return;
    clear[i] = 1;
    queue.push(i);
  };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  for (let q = 0; q < queue.length; q++) for (const n of neighbours(queue[q])) push(n);

  // 2. Halo del JPG.
  for (let pass = 0; pass < fringePasses; pass++) {
    const next: number[] = [];
    for (let i = 0; i < w * h; i++) if (!clear[i] && isFringe(...px(i)) && neighbours(i).some((n) => clear[n])) next.push(i);
    for (const i of next) clear[i] = 1;
  }
  for (let i = 0; i < w * h; i++) if (clear[i]) data[i * 4 + 3] = 0;

  // 3. Franja suave: distancia (en pasos) a lo transparente, solo a través de píxeles claros.
  if (softBand > 0) {
    const dist = new Uint16Array(w * h);
    let frontier: number[] = [];
    for (let i = 0; i < w * h; i++) if (!clear[i] && isLight(...px(i)) && neighbours(i).some((n) => clear[n])) { dist[i] = 1; frontier.push(i); }
    for (let d = 2; d <= softBand && frontier.length; d++) {
      const next: number[] = [];
      for (const i of frontier) for (const n of neighbours(i)) if (!clear[n] && !dist[n] && isLight(...px(n))) { dist[n] = d; next.push(n); }
      frontier = next;
    }
    for (let i = 0; i < w * h; i++) {
      if (!dist[i]) continue;
      const c = px(i);
      const a0 = Math.max(255 - c[0], 255 - c[1], 255 - c[2]) / 255; // «color a alfa» sobre blanco
      const t = dist[i] / (softBand + 1); // 0 junto al borde → 1 hacia dentro
      const alpha = a0 + (1 - a0) * t;
      for (let k = 0; k < 3; k++) {
        const unblended = a0 > 0 ? Math.max(0, Math.min(255, 255 - (255 - c[k]) / a0)) : c[k];
        data[i * 4 + k] = Math.round(unblended * (1 - t) + c[k] * t);
      }
      data[i * 4 + 3] = Math.round(alpha * 255);
    }
  }

  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let i = 0; i < w * h; i++) {
    if (data[i * 4 + 3] === 0) continue;
    const x = i % w, y = (i - x) / w;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}
