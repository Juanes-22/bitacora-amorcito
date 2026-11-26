import Phaser from "phaser";
import type { AssetRegistry } from "../config/assetRegistry";
import { createGameSfxBackend } from "../audio/PhaserSfxBackend";
import type { SfxService } from "../audio/SfxService";
import type { SfxBackend } from "../audio/sfxTypes";
import type { BitacoraConfig, Point } from "../config/types";
import type { GameBridge } from "./bridge/GameBridge";
import { canvasSizeFor, renderScaleFor } from "./renderScale";
import { EXPLORATION_SCENE, ExplorationScene } from "./scenes/ExplorationScene";

export type { AssetFailure } from "./bridge/events";

export interface GameDeps {
  /** IDs de efectos ya consumidos (celebraciones): cada uno se reproduce una sola vez por juego. */
  celebrated: Set<string>;
  config: BitacoraConfig;
  assets: AssetRegistry;
  bridge: GameBridge;
  /** Zona y pies restaurados del guardado; solo se usan en el primer arranque (los cambios de zona traen su spawn). */
  initial?: { zoneId: string; position: Point };
  /** prefers-reduced-motion: sin sacudidas, destellos ni seguimiento suavizado (SPEC 14). */
  reducedMotion: boolean;
  /** Efectos de sonido (SPEC 6.5): uno por juego; el juego le entrega su Sound Manager y la posición del oyente. Opcional. */
  sfx?: SfxService | null;
}

/** Clave del DataManager global de Phaser donde las escenas encuentran sus dependencias. */
export const DEPS_KEY = "app";

export function getDeps(scene: Phaser.Scene): GameDeps {
  return scene.registry.get(DEPS_KEY) as GameDeps;
}

export function createGame(parent: HTMLElement, input: Omit<GameDeps, "celebrated">): Phaser.Game {
  const deps: GameDeps = { ...input, celebrated: new Set() };
  // El lienzo se dibuja a la densidad de la pantalla (hasta 2×) y se muestra a su tamaño CSS: sin esto el navegador estira un
  // lienzo de 1× y el mapa, sobre todo la letra de los letreros, se ve borroso (SPEC 6.3). Phaser no lo hace solo, así que el
  // tamaño interno lo lleva este módulo (modo NONE con zoom 1/densidad) y lo ajusta al contenedor con un ResizeObserver.
  const renderScale = renderScaleFor(window.devicePixelRatio);
  const cssSize = () => ({ width: parent.clientWidth, height: parent.clientHeight });
  const initial = canvasSizeFor(cssSize(), renderScale);
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    pixelArt: true,
    backgroundColor: "#1f2a1f",
    scale: { mode: Phaser.Scale.NONE, width: initial.width, height: initial.height, zoom: 1 / renderScale },
    // El teclado escucha solo en el contenedor del mapa: sin foco no hay captura de flechas (SPEC 6.1).
    input: { keyboard: { target: parent } },
    physics: { default: "arcade", arcade: { gravity: { x: 0, y: 0 }, debug: false } },
    // Pocas descargas a la vez y las imágenes como <img>: así compiten en igualdad con las de la interfaz (con XHR tienen prioridad
    // alta y, en una conexión lenta de móvil, la cabecera y los botones se quedaban sin sus imágenes hasta el final de la carga).
    loader: { maxParallelDownloads: 6, imageLoadType: "HTMLImageElement" },
    callbacks: { preBoot: (g) => g.registry.set(DEPS_KEY, deps) },
    scene: [ExplorationScene],
  });

  // La pausa se decide aquí, fuera de update(): una escena pausada no podría leer una orden (SPEC 11.6).
  const off = deps.bridge.on("app:controls", ({ reasons }) => {
    const scenes = game.scene;
    if (reasons.length > 0) {
      if (scenes.isActive(EXPLORATION_SCENE)) scenes.pause(EXPLORATION_SCENE);
    } else if (scenes.isPaused(EXPLORATION_SCENE)) {
      scenes.resume(EXPLORATION_SCENE);
    }
  });
  game.events.once(Phaser.Core.Events.DESTROY, off);

  // El contenedor cambia de tamaño (ventana, giro del móvil, barra del navegador): el lienzo interno lo sigue a la misma densidad.
  // Phaser emite entonces su evento RESIZE, que recalcula el encuadre de la cámara.
  const observer = new ResizeObserver(() => {
    const next = canvasSizeFor(cssSize(), renderScale);
    if (next.width !== game.scale.width || next.height !== game.scale.height) game.scale.resize(next.width, next.height);
  });
  observer.observe(parent);
  game.events.once(Phaser.Core.Events.DESTROY, () => observer.disconnect());

  // Los efectos de sonido usan el contexto de audio del juego: se conectan cuando arranca y se sueltan al destruirlo (con sus voces y su caché).
  const sfx = deps.sfx;
  if (sfx) {
    // Phaser destruye el juego de forma diferida: en desarrollo (StrictMode) el segundo juego ya se conectó cuando llega el aviso del
    // primero. Por eso cada juego suelta SU reproductor y no el que esté conectado en ese momento.
    let backend: SfxBackend | null = null;
    const attach = () => {
      backend = createGameSfxBackend(game);
      sfx.attach(backend);
    };
    if (game.isBooted) attach();
    else game.events.once(Phaser.Core.Events.BOOT, attach);
    game.events.once(Phaser.Core.Events.DESTROY, () => {
      if (backend) sfx.detach(backend);
    });
  }

  // Solo desarrollo: lo usa el harness de /phaser-playtest y permite inspeccionar escenas y el puente.
  if (import.meta.env.DEV) {
    const w = window as unknown as { __PHASER_GAME__?: Phaser.Game; __BITACORA_BRIDGE__?: GameBridge; __BITACORA_SFX__?: SfxService | null };
    w.__PHASER_GAME__ = game;
    w.__BITACORA_BRIDGE__ = deps.bridge;
    w.__BITACORA_SFX__ = deps.sfx ?? null;
  }
  return game;
}
