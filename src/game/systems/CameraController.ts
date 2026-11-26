import Phaser from "phaser";
import type { GameplayConfig } from "../../config/types";
import type { Player } from "../entities/Player";
import { renderScaleOf } from "../renderScale";
import { cameraBounds, effectiveZoom } from "./framing";
import { syncTextResolution } from "./textResolution";
import type { World } from "./WorldBuilder";

/**
 * Cámara con seguimiento que SIEMPRE cubre el canvas: zoom «cover» acotado y, si la vista aun así excede el
 * mundo, límites ensanchados para centrarlo (SPEC 6.3). Transforma el escenario, no las ventanas HTML ni las
 * coordenadas del mundo. Se recalcula al cambiar el tamaño del contenedor. Devuelve su limpieza.
 */
export function setupCamera(scene: Phaser.Scene, world: World, player: Player, gameplay: GameplayConfig, reducedMotion: boolean): () => void {
  const cam = scene.cameras.main;
  const settings = {
    baseZoom: gameplay.cameraZoom,
    fit: gameplay.camera.fit,
    maxZoom: gameplay.camera.maxZoom,
    playerHeight: player.sprite.displayHeight, // pose de pie: lo que mide el personaje a zoom 1
    minPlayerHeight: gameplay.camera.minPlayerHeight,
  };

  // El lienzo tiene `renderScale` píxeles reales por píxel CSS: el encuadre se calcula en píxeles CSS (como siempre) y la cámara
  // aplica ese zoom por la densidad, así el mundo ocupa lo mismo en pantalla pero con más detalle.
  const renderScale = renderScaleOf(scene);
  const texts = syncTextResolution(scene);
  const frame = () => {
    const view = { width: scene.scale.width / renderScale, height: scene.scale.height / renderScale };
    const zoom = effectiveZoom(view, world, settings);
    const b = cameraBounds(view, zoom, world);
    cam.setZoom(zoom * renderScale);
    cam.setBounds(b.x, b.y, b.width, b.height);
    texts.apply(cam.zoom);
  };

  cam.setRoundPixels(true);
  frame();
  // Sin suavizado con movimiento reducido; con él, un seguimiento corto que no desenfoca el pixel art.
  const lerp = reducedMotion ? 1 : 0.2;
  cam.startFollow(player.sprite, true, lerp, lerp);
  cam.centerOn(player.position.x, player.position.y); // la primera imagen ya sale centrada, sin barrido

  scene.scale.on(Phaser.Scale.Events.RESIZE, frame);
  return () => {
    scene.scale.off(Phaser.Scale.Events.RESIZE, frame);
    texts.dispose();
  };
}
