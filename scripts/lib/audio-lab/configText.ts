import type { AudioConfig, SfxConfig } from "../../../src/config/types";
import { formatValue, valueRangeAt } from "../tiled/jsonStyle";

// Edición de la región `audio.sfx` de bitacora.json por texto: solo cambia esa región (o la añade tras `music`); `audio.music`, el
// contenido y el resto del archivo quedan byte a byte igual.

/** El texto de bitacora.json con `audio.sfx` sustituido o añadido. */
export function setAudioSfx(text: string, sfx: SfxConfig): string {
  const formatted = formatValue(sfx, 4, "sfx");
  const current = valueRangeAt(text, ["audio", "sfx"]);
  if (current) return text.slice(0, current.start) + formatted + text.slice(current.end);
  const audio = valueRangeAt(text, ["audio"]);
  if (!audio) throw new Error("bitacora.json no tiene «audio»");
  const close = text.lastIndexOf("}", audio.end - 1);
  const lastValueEnd = text.slice(0, close).replace(/\s+$/, "").length;
  return `${text.slice(0, lastValueEnd)},\n    "sfx": ${formatted}${text.slice(lastValueEnd)}`;
}

/** `audio.sfx` tal como está en el texto, o `undefined` si no lo tiene. */
export function readAudioSfx(text: string): SfxConfig | undefined {
  const r = valueRangeAt(text, ["audio", "sfx"]);
  return r ? (JSON.parse(text.slice(r.start, r.end)) as SfxConfig) : undefined;
}

/** `audio.music` tal como está en el texto. */
export function readAudioMusic(text: string): AudioConfig["music"] | undefined {
  const r = valueRangeAt(text, ["audio", "music"]);
  return r ? (JSON.parse(text.slice(r.start, r.end)) as AudioConfig["music"]) : undefined;
}

/**
 * El texto de bitacora.json con `audio.music` sustituido: solo cambia esa región (las claves en su orden de siempre: `active`, `tracks`,
 * `rotation`, `volume`, `crossfadeMs`), así que `audio.sfx`, el contenido y el resto del archivo quedan byte a byte igual.
 */
export function setAudioMusic(text: string, music: AudioConfig["music"]): string {
  const current = valueRangeAt(text, ["audio", "music"]);
  if (!current) throw new Error("bitacora.json no tiene «audio.music»");
  const ordered = { active: music.active, tracks: music.tracks, rotation: music.rotation, volume: music.volume, crossfadeMs: music.crossfadeMs };
  return text.slice(0, current.start) + formatValue(ordered, 4, "music") + text.slice(current.end);
}
