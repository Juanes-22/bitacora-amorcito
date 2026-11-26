import { describe, expect, it } from "vitest";
import { MAX_RENDER_SCALE, canvasSizeFor, renderScaleFor, textResolutionFor } from "../game/renderScale";

describe("densidad de dibujo del mapa (SPEC 6.3)", () => {
  it("sigue la densidad de la pantalla entre 1 y 2", () => {
    expect(renderScaleFor(1)).toBe(1);
    expect(renderScaleFor(1.25)).toBe(1.25);
    expect(renderScaleFor(2)).toBe(2);
    expect(renderScaleFor(3)).toBe(MAX_RENDER_SCALE); // un iPhone de densidad 3 dibuja a 2×
    expect(MAX_RENDER_SCALE).toBe(2);
  });

  it("sin una densidad válida dibuja a 1×", () => {
    for (const dpr of [undefined, 0, -1, Number.NaN, 0.5]) expect(renderScaleFor(dpr)).toBe(1);
  });

  it("el lienzo interno es el contenedor por la densidad, redondeado y nunca vacío", () => {
    expect(canvasSizeFor({ width: 968, height: 756 }, 2)).toEqual({ width: 1936, height: 1512 });
    expect(canvasSizeFor({ width: 393.5, height: 664 }, 2)).toEqual({ width: 787, height: 1328 });
    expect(canvasSizeFor({ width: 0, height: 0 }, 2)).toEqual({ width: 1, height: 1 });
  });

  it("el texto se rasteriza al zoom real de la cámara (por su propia escala), entre 1 y 8", () => {
    expect(textResolutionFor(2)).toBe(2);
    expect(textResolutionFor(2.62)).toBe(2.62);
    expect(textResolutionFor(1.3, 2)).toBe(2.6);
    expect(textResolutionFor(1.3, -1)).toBe(1.3); // un texto reflejado se mide por su tamaño
    expect(textResolutionFor(0.4)).toBe(1);
    expect(textResolutionFor(12)).toBe(8);
  });
});
