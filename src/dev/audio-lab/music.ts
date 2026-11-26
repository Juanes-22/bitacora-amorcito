import { MusicPlayer, type MusicOptions, type MusicStatus, type MusicTrack } from "../../audio/MusicPlayer";
import type { AssetRegistry } from "../../config/assetRegistry";
import type { AudioConfig } from "../../config/types";
import { isLocalAssetId, localKeyOf, type LocalFile } from "./draft";

/**
 * La música en el laboratorio de sonidos (SPEC 6.5): escuchar y probar la lista de pistas, el orden, el volumen y el fundido ANTES de
 * guardarlos. La prueba la reproduce un reproductor propio del laboratorio (`MusicPlayer` con la configuración del borrador) mientras
 * la música real de la sesión se calla con su mezcla; así se oye el borrador aunque la música del proyecto esté desactivada. «Aplicar a
 * esta sesión» sí cambia el reproductor real, en vivo. Sin interfaz: lo usa el controlador.
 */

export interface MusicSnapshot {
  /** El reproductor de prueba existe (se está probando). */
  previewing: boolean;
  status: MusicStatus | "off";
  trackId: string | null;
  title: string;
  artist: string;
  timeSeconds: number;
  durationSeconds: number | null;
  /** Pistas que fallaron al cargar o reproducirse. */
  failed: string[];
}

export const NO_MUSIC: MusicSnapshot = { previewing: false, status: "off", trackId: null, title: "", artist: "", timeSeconds: 0, durationSeconds: null, failed: [] };

export interface MusicSessionDeps {
  /** El reproductor real de la sesión (`null` si la música está desactivada o sin pistas en el proyecto). */
  main: MusicPlayer | null;
  assets: AssetRegistry;
  /** Para pruebas: cómo se crea el reproductor de prueba. */
  create?: (options: MusicOptions) => MusicPlayer;
}

export type MusicConfig = AudioConfig["music"];

export class MusicSession {
  private preview: MusicPlayer | null = null;
  private ducked = false;
  /** El laboratorio detuvo la música real (la desactivó en la sesión): al volver a activarla se arranca de nuevo. */
  private mainStopped = false;
  private readonly create: (options: MusicOptions) => MusicPlayer;

  constructor(private readonly deps: MusicSessionDeps) {
    this.create = deps.create ?? ((options) => new MusicPlayer(options, false));
  }

  // ---- pistas ----------------------------------------------------------------------------------------------------

  /** Los recursos de música del catálogo (los que se pueden poner en la lista). */
  catalog(): Array<{ id: string; label: string; durationSeconds?: number }> {
    return this.deps.assets
      .entries()
      .filter(([, e]) => e.kind === "music")
      .map(([id, e]) => ({ id, label: e.credit?.title ?? e.label, durationSeconds: e.durationSeconds }));
  }

  /** Una pista de la lista como la entiende el reproductor: del catálogo (su URL y su crédito) o un archivo local. */
  trackOf(id: string, files: readonly LocalFile[]): MusicTrack | null {
    if (isLocalAssetId(id)) {
      const f = files.find((x) => x.key === localKeyOf(id));
      return f?.url ? { id, url: f.url, title: f.credit?.title || f.name, artist: f.credit?.artist ?? "" } : null;
    }
    if (!this.deps.assets.has(id)) return null;
    const entry = this.deps.assets.get(id);
    return { id, url: this.deps.assets.url(id), title: entry.credit?.title ?? entry.label, artist: entry.credit?.artist ?? "" };
  }

  /** La configuración del reproductor para esta música; las pistas que no existen se omiten (se avisan al validar, no al oír). */
  options(config: MusicConfig, files: readonly LocalFile[]): MusicOptions {
    return { tracks: config.tracks.map((id) => this.trackOf(id, files)).filter((t): t is MusicTrack => t !== null), order: config.rotation, volume: config.volume, crossfadeMs: config.crossfadeMs };
  }

  durationOf(id: string, files: readonly LocalFile[]): number | undefined {
    if (isLocalAssetId(id)) return files.find((x) => x.key === localKeyOf(id))?.durationSeconds;
    return this.deps.assets.has(id) ? this.deps.assets.get(id).durationSeconds : undefined;
  }

  /** El fundido más largo que admite la lista: menos de la mitad de la pista más corta (la misma regla que valida el proyecto). */
  crossfadeLimitMs(ids: readonly string[], files: readonly LocalFile[]): number | null {
    const durations = ids.map((id) => this.durationOf(id, files)).filter((d): d is number => d !== undefined && d > 0);
    return durations.length ? Math.ceil((Math.min(...durations) * 1000) / 2) - 1 : null;
  }

  // ---- la prueba -------------------------------------------------------------------------------------------------

  /** Empieza a probar desde la pista `index` de la lista. Devuelve un aviso si no pudo (lista vacía, pista inexistente). */
  start(config: MusicConfig, files: readonly LocalFile[], index = 0): string | null {
    const options = this.options(config, files);
    if (options.tracks.length === 0) return "La lista no tiene ninguna pista que se pueda reproducir.";
    const wanted = this.trackOf(config.tracks[index], files);
    const at = wanted ? options.tracks.findIndex((t) => t.id === wanted.id) : 0;
    if (!this.preview) this.preview = this.create(options);
    else this.preview.reconfigure(options);
    this.duck(true);
    if (!this.preview.jumpTo(Math.max(0, at))) return "No se pudo empezar esa pista.";
    return null;
  }

  /** El borrador cambió: lo que suena en la prueba lo sigue en el acto (volumen, fundido, orden y lista). */
  follow(config: MusicConfig, files: readonly LocalFile[]): void {
    this.preview?.reconfigure(this.options(config, files));
  }

  skip(): boolean {
    return this.preview?.skip() ?? false;
  }

  /** Lleva la pista a unos segundos de su final para oír el fundido con la siguiente sin esperar. */
  fadeTest(crossfadeMs: number): boolean {
    return this.preview?.seekNearEnd(crossfadeMs / 1000 + 4) ?? false;
  }

  /** Detiene la prueba y devuelve su sitio a la música real. */
  stop(): void {
    this.preview?.dispose();
    this.preview = null;
    this.duck(false);
  }

  get active(): boolean {
    return this.preview !== null;
  }

  /** Lo que suena ahora en la prueba (para el panel). */
  snapshot(): MusicSnapshot {
    const p = this.preview;
    if (!p) return NO_MUSIC;
    const state = p.getState();
    const progress = p.progress();
    return {
      previewing: true,
      status: state.status,
      trackId: state.track?.id ?? null,
      title: state.track?.title ?? "",
      artist: state.track?.artist ?? "",
      timeSeconds: progress?.timeSeconds ?? 0,
      durationSeconds: progress?.durationSeconds ?? null,
      failed: [...state.failed],
    };
  }

  // ---- la sesión -------------------------------------------------------------------------------------------------

  /**
   * Aplica el borrador al reproductor REAL del juego, en vivo. Con la música desactivada se detiene. Si el proyecto no tiene reproductor
   * (música desactivada o sin pistas al cargar) no hay nada que cambiar en la sesión: se explica en el aviso.
   */
  applyToSession(config: MusicConfig, files: readonly LocalFile[]): string | null {
    const main = this.deps.main;
    if (!main) return config.active ? "La música del juego estaba desactivada al cargar: para oírla en el recorrido guarda el ajuste y recarga. La prueba del laboratorio sí la reproduce." : null;
    if (!config.active) {
      main.dispose();
      this.mainStopped = true;
      return "La música de la sesión se detuvo (desactivada). Para volver a oírla, activa la música y aplica de nuevo.";
    }
    main.reconfigure(this.options(config, files));
    if (this.mainStopped) {
      this.mainStopped = false;
      main.start(); // el clic en «Aplicar» es el gesto del visitante que hace falta
    }
    return null;
  }

  /** La música real de la sesión vuelve a lo guardado en el proyecto (al restablecer). */
  restoreSession(saved: MusicConfig): void {
    this.deps.main?.reconfigure(this.options(saved, []));
  }

  dispose(): void {
    this.stop();
  }

  // ---- mezcla ------------------------------------------------------------------------------------------------------

  /** Mientras se prueba, la música real calla (con la mezcla de sesión, sin tocar el silencio ni las preferencias). */
  private duck(on: boolean): void {
    const main = this.deps.main;
    if (!main) return;
    if (on && !this.ducked) {
      this.ducked = true;
      main.setSessionGain(0);
    } else if (!on && this.ducked) {
      this.ducked = false;
      main.setSessionGain(1);
    }
  }
}
