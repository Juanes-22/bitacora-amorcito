import Phaser from "phaser";
import { textResolutionFor } from "../renderScale";

/**
 * Mantiene todos los textos de la escena (letreros, números, estados, portales) rasterizados al zoom real de la cámara, para
 * que se lean nítidos (SPEC 6.3). Se aplica a los que ya existen cada vez que cambia el zoom y a los que se crean después.
 * Devuelve `apply(zoom)` y su limpieza.
 */
export function syncTextResolution(scene: Phaser.Scene): { apply: (zoom: number) => void; dispose: () => void } {
  let zoom = scene.cameras.main.zoom;
  const fit = (text: Phaser.GameObjects.Text) => {
    const resolution = textResolutionFor(zoom, text.scaleX);
    if (Math.abs(text.style.resolution - resolution) > 0.001) text.setResolution(resolution);
  };
  const onAdded = (object: Phaser.GameObjects.GameObject) => {
    if (object instanceof Phaser.GameObjects.Text) fit(object);
  };
  const apply = (next: number) => {
    zoom = next;
    for (const object of scene.children.list) if (object instanceof Phaser.GameObjects.Text) fit(object);
  };
  scene.events.on(Phaser.Scenes.Events.ADDED_TO_SCENE, onAdded);
  return { apply, dispose: () => void scene.events.off(Phaser.Scenes.Events.ADDED_TO_SCENE, onAdded) };
}
