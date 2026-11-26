import { afterEach, describe, expect, it, vi } from "vitest";
import bitacoraJson from "./fixtures/realConfig";
import { ControlReasons } from "../app/controlReasons";
import { MusicPlayer, type AudioLike, type MusicOptions } from "../audio/MusicPlayer";
import type { LoadedSound } from "../audio/sfxTypes";
import type { BitacoraConfig, MapSound } from "../config/types";
import { AudioLabController } from "../dev/audio-lab/controller";
import {
  base64ToBytes, buildPackage, buildSaveRequest, bytesToBase64, changesFor, clampPreset, clampSound, draftsFromPackage, emptyDrafts, formatOf, hasDrafts, isLocalAssetId, localAssetId, newSound, musicWith, clampMusic,
  parsePackage, sfxWith, soundKey, splitSoundKey, zoneSoundsWith, type Drafts, type LocalFile,
} from "../dev/audio-lab/draft";
import { AUDIO_LAB_LIMITS, type FileVersions, type SaveResult } from "../dev/audio-lab/protocol";
import { GameBridge } from "../game/bridge/GameBridge";
import { FakeBackend, flush, harness, registry } from "./fixtures/fakeSfx";

// Laboratorio de sonidos (SPEC 6.5): el modelo de borradores y el controlador, sin navegador ni audio real.

const config = bitacoraJson as unknown as BitacoraConfig;
const BASE: FileVersions = { manifest: "m", project: "p", maps: "x", config: "c", zones: { "zona-a": "a", "zona-b": "b" } };
const river = (): MapSound => structuredClone(config.maps["zona-a"].sounds!["rio-pradera"]);
const file = (key: string, over: Partial<LocalFile> = {}): LocalFile => ({ key, name: `${key}.wav`, label: `Efecto ${key}`, data: new Uint8Array([1, 2, 3]).buffer, durationSeconds: 0.5, sizeBytes: 3, decodedBytes: 1000, format: "wav", ...over });

describe("modelo de borradores (AC-93, AC-94)", () => {
  it("clampSound deja cada campo dentro del contrato", () => {
    const s = clampSound({ ...river(), volume: 3, rate: 0.1, fadeInMs: -50, fadeOutMs: 1e9, label: "   ", playback: { mode: "interval", minMs: 9000, maxMs: 100 }, innerRadius: 900, radius: 100 } as MapSound);
    expect(s).toMatchObject({ volume: 1, rate: 0.5, fadeInMs: 0, fadeOutMs: 60000, label: "Sonido", playback: { mode: "interval", minMs: 9000, maxMs: 9000 } });
    expect((s as { innerRadius: number; radius: number }).innerRadius).toBeLessThanOrEqual((s as { radius: number }).radius);
    expect(clampSound({ ...river(), volume: Number.NaN } as MapSound).volume).toBe(0);
    expect(clampPreset({ assetId: "x", volume: -1, rate: 5 })).toEqual({ assetId: "x", volume: 0, rate: 2 });
  });

  it("newSound crea un punto o un área con los valores por defecto de Tiled", () => {
    expect(newSound("point", "audio.sfx.test-wind", { x: 10.4, y: 20.6 })).toMatchObject({ shape: "point", position: { x: 10, y: 21 }, volume: 0.3, rate: 1, playback: { mode: "loop" }, enabled: true });
    expect(newSound("rect", "audio.sfx.test-wind", { x: 300, y: 300 })).toMatchObject({ shape: "rect", edgeFadePx: 80 });
  });

  it("zoneSoundsWith y sfxWith aplican los borradores sin tocar lo guardado", () => {
    const d = emptyDrafts();
    d.sounds[soundKey("zona-a", "rio-pradera")] = { ...river(), volume: 0.9 } as MapSound;
    d.sounds[soundKey("zona-a", "nuevo")] = newSound("point", "audio.sfx.test-wind", { x: 5, y: 5 });
    d.sounds[soundKey("zona-b", "otro")] = newSound("point", "audio.sfx.test-wind", { x: 5, y: 5 });
    const zone = zoneSoundsWith("zona-a", config.maps["zona-a"].sounds, d);
    expect(Object.keys(zone).sort()).toEqual(["nuevo", "pajaros-cerezo", "rio-pradera"]);
    expect(zone["rio-pradera"].volume).toBe(0.9);
    expect(config.maps["zona-a"].sounds!["rio-pradera"].volume).not.toBe(0.9);
    d.presets["ui.open"] = null;
    d.presets["portal.travel"] = { assetId: "audio.sfx.test-portal", volume: 0.2, rate: 1 };
    d.general = { volume: 0.5 };
    const sfx = sfxWith(config.audio.sfx, d)!;
    expect(sfx.events?.["ui.open"]).toBeUndefined();
    expect(sfx.events?.["portal.travel"]?.volume).toBe(0.2);
    expect(sfx.volume).toBe(0.5);
    expect(config.audio.sfx?.events?.["ui.open"]).toBeDefined();
    expect(sfxWith(undefined, emptyDrafts())).toBeUndefined();
  });

  it("changesFor reparte los borradores por alcance y traduce los archivos locales a `assetKey`", () => {
    const d: Drafts = {
      sounds: { [soundKey("zona-a", "rio-pradera")]: { ...river(), assetId: "local:7" } as MapSound, [soundKey("zona-b", "x")]: newSound("point", "audio.sfx.test-wind", { x: 1, y: 1 }) },
      presets: { "badge.earned": { assetId: "local:8", volume: 0.5, rate: 1 }, "ui.open": null },
      general: { maxVoices: 6 },
      music: {},
    };
    expect(changesFor(d, { kind: "emitter", zoneId: "zona-a", soundId: "rio-pradera" })).toEqual([expect.objectContaining({ type: "sound", assetKey: "7" })]);
    expect(changesFor(d, { kind: "emitter", zoneId: "zona-b", soundId: "x" })[0]).not.toHaveProperty("assetKey");
    expect(changesFor(d, { kind: "preset", event: "badge.earned" })).toEqual([expect.objectContaining({ type: "preset", assetKey: "8" })]);
    expect(changesFor(d, { kind: "preset", event: "ui.open" })).toEqual([{ type: "preset", event: "ui.open", preset: null }]);
    expect(changesFor(d, { kind: "preset", event: "portal.travel" })).toEqual([]);
    expect(changesFor(d, { kind: "general" })).toEqual([{ type: "general", sfx: { maxVoices: 6 } }]);
    expect(changesFor(d, "all")).toHaveLength(5);
    expect(hasDrafts(d)).toBe(true);
    expect(hasDrafts(emptyDrafts())).toBe(false);
  });

  it("buildSaveRequest incluye solo los archivos que el alcance usa y avisa si falta alguno", () => {
    const d: Drafts = { sounds: { [soundKey("zona-a", "rio-pradera")]: { ...river(), assetId: "local:7" } as MapSound }, presets: { "badge.earned": { assetId: "local:8", volume: 0.5, rate: 1 } }, general: {}, music: {} };
    const files = new Map([["7", file("7")], ["8", file("8")]]);
    const one = buildSaveRequest(BASE, d, files, { kind: "emitter", zoneId: "zona-a", soundId: "rio-pradera" });
    expect("error" in one).toBe(false);
    if (!("error" in one)) {
      expect(one.assets.map((a) => a.key)).toEqual(["7"]);
      expect(one.assets[0]).toMatchObject({ name: "7.wav", durationSeconds: 0.5 });
      expect(base64ToBytes(one.assets[0].dataBase64).byteLength).toBe(3);
    }
    expect(buildSaveRequest(BASE, d, new Map(), "all")).toEqual({ error: expect.stringContaining("ya no está cargado") });
    expect(buildSaveRequest(BASE, emptyDrafts(), files, "all")).toEqual({ error: expect.stringContaining("no hay cambios") });
  });

  it("el paquete de ajustes se exporta, se lee y se convierte otra vez en borradores", () => {
    const d: Drafts = { sounds: { [soundKey("zona-a", "rio-pradera")]: { ...river(), assetId: "local:7", volume: 0.4 } as MapSound }, presets: { "portal.travel": { assetId: "audio.sfx.test-portal", volume: 0.1, rate: 1 } }, general: { active: false }, music: {} };
    const pkg = buildPackage(BASE, d, new Map([["7", file("7")]]), new Date("2026-10-05T12:00:00Z"));
    expect("error" in pkg).toBe(false);
    if ("error" in pkg) return;
    expect(pkg).toMatchObject({ format: "bitacora-audio-lab", version: 1, exportedAt: "2026-10-05T12:00:00.000Z", base: BASE });
    const parsed = parsePackage(JSON.stringify(pkg));
    expect("error" in parsed).toBe(false);
    if ("error" in parsed) return;
    const back = draftsFromPackage(parsed);
    expect(back.sounds[soundKey("zona-a", "rio-pradera")]).toMatchObject({ assetId: "local:7", volume: 0.4 });
    expect(back.presets["portal.travel"]?.volume).toBe(0.1);
    expect(back.general).toEqual({ active: false });
    expect(buildPackage(BASE, emptyDrafts(), new Map())).toEqual({ error: expect.any(String) });
  });

  it("parsePackage rechaza lo que no es un paquete o es de otra versión", () => {
    expect(parsePackage("no json")).toEqual({ error: "el archivo no es JSON" });
    expect(parsePackage("{}")).toEqual({ error: expect.stringContaining("no es un paquete") });
    expect(parsePackage(JSON.stringify({ format: "bitacora-audio-lab", version: 2 }))).toEqual({ error: expect.stringContaining("versión") });
    expect(parsePackage(JSON.stringify({ format: "bitacora-audio-lab", version: 1, changes: [] }))).toEqual({ error: expect.stringContaining("faltan") });
  });

  it("la música: el borrador se mezcla con lo guardado, se recorta y viaja como un cambio con sus archivos", () => {
    const saved = { active: true, tracks: ["audio.music.a", "audio.music.b"], rotation: "sequential" as const, volume: 0.3, crossfadeMs: 1000 };
    expect(musicWith(saved, { volume: 0.5, tracks: ["audio.music.b"] })).toEqual({ ...saved, volume: 0.5, tracks: ["audio.music.b"] });
    expect(musicWith(saved, {})).toEqual(saved);
    expect(clampMusic({ volume: 2, crossfadeMs: -3.4, tracks: ["x", "x", "y"] })).toEqual({ volume: 1, crossfadeMs: 0, tracks: ["x", "y"] });
    const d = emptyDrafts();
    d.music = { volume: 0.5, tracks: ["audio.music.a", "local:7"] };
    expect(changesFor(d, { kind: "music" })).toEqual([{ type: "music", music: d.music }]);
    expect(changesFor(d, "all")).toEqual([{ type: "music", music: d.music }]);
    expect(changesFor(emptyDrafts(), { kind: "music" })).toEqual([]);
    const files = new Map([["7", file("7", { kind: "music", credit: { title: "T", artist: "A", license: "L", attribution: "", verified: false } })]]);
    const req = buildSaveRequest(BASE, d, files, { kind: "music" });
    expect("error" in req).toBe(false);
    if (!("error" in req)) expect(req.assets).toEqual([expect.objectContaining({ key: "7", kind: "music", credit: { title: "T", artist: "A", license: "L", attribution: "", verified: false } })]);
    expect(buildSaveRequest(BASE, d, new Map(), { kind: "music" })).toEqual({ error: expect.stringContaining("ya no está cargado") });
    expect(hasDrafts(d)).toBe(true);
    const pkg = buildPackage(BASE, d, files);
    expect("error" in pkg).toBe(false);
    if (!("error" in pkg)) expect(draftsFromPackage(pkg).music).toEqual(d.music);
  });

  it("base64 ida y vuelta con datos grandes, y utilidades de nombres", () => {
    const big = new Uint8Array(300_000).map((_, i) => i % 251);
    expect(new Uint8Array(base64ToBytes(bytesToBase64(big.buffer)))).toEqual(big);
    expect(formatOf("a.WAV")).toBe("wav");
    expect(formatOf("a.flac")).toBeNull();
    expect(formatOf("sinextension")).toBeNull();
    expect(isLocalAssetId("local:3")).toBe(true);
    expect(isLocalAssetId("audio.sfx.test-river")).toBe(false);
    expect(splitSoundKey("zona-a/rio-pradera")).toEqual({ zoneId: "zona-a", soundId: "rio-pradera" });
  });
});

describe("AudioLabController (AC-93, AC-94)", () => {
  const storage = () => {
    const data = new Map<string, string>();
    return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
  };
  const fakeAudio = (): AudioLike => ({ src: "", volume: 0, currentTime: 0, duration: 100, paused: true, preload: "", play: () => Promise.resolve(), pause: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined });
  const timers: Array<() => void> = [];
  afterEach(() => {
    timers.splice(0).forEach((t) => t());
    vi.useRealTimers();
  });

  async function setup(fetcher?: typeof fetch) {
    const h = await harness();
    h.svc.setZone("zona-a", config.maps["zona-a"].sounds, 1);
    h.svc.setListener({ x: 200, y: 200 });
    const bridge = new GameBridge();
    const controls = new ControlReasons(bridge);
    const published: string[][] = [];
    bridge.on("app:controls", (e) => published.push([...e.reasons]));
    const music = new MusicPlayer({ tracks: [{ id: "a", url: "a.mp3", title: "A", artist: "" }], order: "sequential", volume: 0.3, crossfadeMs: 100 }, false, { createAudio: fakeAudio, visibility: { isHidden: () => false, subscribe: () => () => undefined } });
    const store = storage();
    const clock = { now: 0 };
    const lab = new AudioLabController({ sfx: h.svc, music, config, assets: registry, controls, fetcher, storage: store, now: () => clock.now });
    timers.push(() => lab.dispose());
    return { h, lab, controls, published, music, store, clock };
  }
  const okResult = (over: Partial<Extract<SaveResult, { ok: true }>> = {}): SaveResult => ({ ok: true, versions: { ...BASE, maps: "nueva" }, saved: ["zona-a.rio-pradera: actualizado"], assets: {}, warnings: [], ...over });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fakeServer = (save: (body: unknown, url: string) => Response | Promise<Response> = () => json(okResult())) => {
    const calls: Array<{ url: string; body?: unknown }> = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, body });
      if (String(url).endsWith("/state")) return json({ ok: true, versions: BASE, zones: ["zona-a", "zona-b"] });
      return save(body, String(url));
    }) as unknown as typeof fetch;
    return { fetcher, calls };
  };

  it("abrir congela el mapa con el motivo «audio-lab» y cerrar lo quita junto con el oyente virtual, las pruebas y el solo", async () => {
    const { lab, controls, h, music } = await setup(fakeServer().fetcher);
    await lab.opened();
    expect(controls.has("audio-lab")).toBe(true);
    expect(h.svc.diagnostics().listenerVirtual).toBe(true);
    await lab.playEmitter("zona-a", "rio-pradera");
    lab.select({ kind: "emitter", zoneId: "zona-a", soundId: "rio-pradera" });
    lab.setSolo(true);
    expect(music.mixGain).toBe(0);
    lab.closed();
    expect(controls.has("audio-lab")).toBe(false);
    expect(h.svc.diagnostics().listenerVirtual).toBe(false);
    expect(h.svc.diagnostics().voices.filter((v) => v.kind === "test")).toHaveLength(0);
    expect(music.mixGain).toBe(1);
    expect(lab.getState().solo).toBe(false);
  });

  it("el modo recorrido quita la pausa y vuelve a poner al oyente en Vanessa; las reglas de otros motivos siguen intactas", async () => {
    const { lab, controls } = await setup(fakeServer().fetcher);
    controls.add("reading");
    await lab.opened();
    lab.setMode("walking");
    expect(controls.has("audio-lab")).toBe(false);
    expect(controls.has("reading")).toBe(true); // el laboratorio no pisa los motivos de la lectura
    lab.setMode("virtual");
    expect(controls.has("audio-lab")).toBe(true);
  });

  it("editar crea un borrador; volver al valor guardado lo quita; restablecer descarta", async () => {
    const { lab } = await setup(fakeServer().fetcher);
    const saved = lab.savedSound("zona-a", "rio-pradera")!;
    lab.editSound("zona-a", "rio-pradera", { ...saved, volume: 0.9 } as MapSound);
    expect(lab.dirty).toBe(true);
    expect(lab.soundOf("zona-a", "rio-pradera")?.volume).toBe(0.9);
    lab.editSound("zona-a", "rio-pradera", saved);
    expect(lab.dirty).toBe(false);
    lab.editSound("zona-a", "rio-pradera", { ...saved, rate: 1.5 } as MapSound);
    lab.reset({ kind: "emitter", zoneId: "zona-a", soundId: "rio-pradera" });
    expect(lab.dirty).toBe(false);
    expect(lab.soundOf("zona-a", "rio-pradera")).toEqual(saved);
  });

  it("un cambio sobre un emisor que suena en el mapa se aplica en vivo; «Aplicar a esta sesión» incluye los emisores nuevos", async () => {
    const { lab, h } = await setup(fakeServer().fetcher);
    const saved = lab.savedSound("zona-a", "rio-pradera")!;
    lab.editSound("zona-a", "rio-pradera", { ...saved, volume: 0.77 } as MapSound);
    expect(h.svc.liveSound("rio-pradera")?.volume).toBe(0.77);
    lab.select(null);
    const id = lab.addEmitter("point", "audio.sfx.test-wind");
    expect(h.svc.emitterIds()).not.toContain(id); // aún solo es un borrador
    lab.apply();
    expect(h.svc.emitterIds()).toContain(id);
    expect(lab.getState().applied).toBe(true);
    lab.reset("all");
    expect(h.svc.emitterIds()).not.toContain(id);
    expect(h.svc.liveSound("rio-pradera")?.volume).toBe(saved.volume);
  });

  it("los ajustes generales y los presets son borradores que se aplican y se restablecen", async () => {
    const { lab, h } = await setup(fakeServer().fetcher);
    lab.editGeneral({ volume: 0.2, maxVoices: 3 });
    expect(h.svc.master).toBe(0.2);
    expect(lab.getState().drafts.general).toEqual({ volume: 0.2, maxVoices: 3 });
    lab.editGeneral({ volume: config.audio.sfx!.volume }); // vuelve al guardado: deja de ser borrador
    expect(lab.getState().drafts.general).toEqual({ maxVoices: 3 });
    lab.editPreset("ui.open", { assetId: "audio.sfx.test-ui-confirm", volume: 0.9, rate: 1.5 });
    expect(lab.presetOf("ui.open")).toEqual({ assetId: "audio.sfx.test-ui-confirm", volume: 0.9, rate: 1.5 });
    lab.editPreset("ui.open", null);
    expect(lab.presetOf("ui.open")).toBeNull();
    lab.reset({ kind: "preset", event: "ui.open" });
    expect(lab.presetOf("ui.open")).toEqual(config.audio.sfx!.events!["ui.open"]);
    lab.reset("all");
    expect(h.svc.master).toBe(config.audio.sfx!.volume);
  });

  it("«Probar» respeta el silencio global, aplica la distancia y los cambios en vivo, y «Detener» apaga con el fundido", async () => {
    const { lab, h, clock } = await setup(fakeServer().fetcher);
    await lab.opened();
    lab.moveListener({ x: 1110, y: 780 }); // sobre el río
    await lab.playEmitter("zona-a", "rio-pradera");
    await flush();
    const voice = () => h.svc.diagnostics().voices.find((v) => v.kind === "test");
    expect(voice()).toMatchObject({ kind: "test", key: "audio.sfx.test-river", loop: true });
    expect(voice()?.factors.spatial).toBe(1);
    lab.moveListener({ x: 1110 + 150, y: 780 });
    clock.now += 100;
    (lab as unknown as { step(): void }).step();
    expect(voice()?.factors.spatial).toBeLessThan(1);
    expect(voice()?.factors.spatial).toBeGreaterThan(0);
    lab.setSpatialTest(false);
    clock.now += 100;
    (lab as unknown as { step(): void }).step();
    expect(voice()?.factors.spatial).toBe(1);
    lab.editSound("zona-a", "rio-pradera", { ...lab.soundOf("zona-a", "rio-pradera")!, volume: 0.05 } as MapSound);
    clock.now += 100;
    (lab as unknown as { step(): void }).step();
    expect(voice()?.factors.base).toBe(0.05);
    lab.stopEmitter("zona-a", "rio-pradera");
    clock.now += 1000; // más que el fundido de salida
    (lab as unknown as { step(): void }).step();
    expect(voice()).toBeUndefined();
    // Silenciado el juego, la prueba no suena y se explica por qué
    h.svc.setMuted(true);
    await lab.playEmitter("zona-a", "rio-pradera");
    expect(voice()).toBeUndefined();
    expect(lab.getState().notice).toContain("silenciado");
  });

  it("«Detener todo» calla también el ambiente hasta «Reanudar»", async () => {
    const { lab, h } = await setup(fakeServer().fetcher);
    lab.moveListener({ x: 1110, y: 780 });
    h.svc.setListener({ x: 1110, y: 780 });
    await flush();
    h.advance(1500);
    expect(h.svc.diagnostics().voices.some((v) => v.kind === "ambient")).toBe(true);
    lab.stopAll();
    h.advance(1500);
    expect(h.svc.diagnostics().voices).toHaveLength(0);
    expect(lab.getState().ambientPaused).toBe(true);
    lab.resumeAmbient();
    h.advance(1500);
    expect(h.svc.diagnostics().voices.some((v) => v.kind === "ambient")).toBe(true);
  });

  it("guardar: comprueba, manda los cambios del alcance con las huellas vistas y deja el borrador limpio", async () => {
    const server = fakeServer();
    const { lab } = await setup(server.fetcher);
    await lab.opened();
    const sel = { kind: "emitter", zoneId: "zona-a", soundId: "rio-pradera" } as const;
    lab.select(sel);
    expect(lab.canSave(sel)).toContain("No hay cambios");
    lab.editSound("zona-a", "rio-pradera", { ...lab.savedSound("zona-a", "rio-pradera")!, volume: 0.6 } as MapSound);
    expect(lab.canSave(sel)).toBeNull();
    await lab.save(sel, true);
    expect(lab.getState().save.status).toBe("ok");
    expect(server.calls.at(-1)?.url).toContain("dryRun=1");
    expect(lab.dirty).toBe(true); // comprobar no guarda
    await lab.save(sel);
    const last = server.calls.at(-1)!;
    expect(last.url).toBe("/__audio-lab/save");
    expect(last.body).toMatchObject({ version: 1, base: BASE, assets: [], changes: [{ type: "sound", zoneId: "zona-a", soundId: "rio-pradera" }] });
    expect(lab.getState().save.status).toBe("ok");
    expect(lab.dirty).toBe(false);
    expect(lab.getState().server.versions?.maps).toBe("nueva");
  });

  it("un conflicto o un error del servidor deja el borrador y muestra los motivos; sin servidor se explica", async () => {
    const conflict = fakeServer(() => json({ ok: false, reason: "conflict", errors: ["cambió en el disco desde que se abrió"], changed: ["x"] }, 409));
    const { lab } = await setup(conflict.fetcher);
    await lab.opened();
    const sel = { kind: "emitter", zoneId: "zona-a", soundId: "rio-pradera" } as const;
    lab.editSound("zona-a", "rio-pradera", { ...lab.savedSound("zona-a", "rio-pradera")!, volume: 0.6 } as MapSound);
    await lab.save(sel);
    expect(lab.getState().save).toMatchObject({ status: "error", messages: ["cambió en el disco desde que se abrió"] });
    expect(lab.dirty).toBe(true);

    const offline = (async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch;
    const second = await setup(offline);
    await second.lab.opened();
    expect(second.lab.getState().server.status).toBe("offline");
    second.lab.select(sel);
    expect(second.lab.canSave(sel)).toContain("npm run dev");
  });

  it("no se puede guardar un emisor de una zona sin mapa de Tiled", async () => {
    const server = fakeServer();
    const { lab } = await setup(server.fetcher);
    await lab.opened();
    lab.select({ kind: "emitter", zoneId: "zona-a", soundId: "rio-pradera" });
    const sound = newSound("point", "audio.sfx.test-wind", { x: 5, y: 5 });
    lab.editSound("zona-z", "nuevo", sound);
    expect(lab.canSave({ kind: "emitter", zoneId: "zona-z", soundId: "nuevo" })).toContain("no tiene mapa de Tiled");
  });

  it("los borradores y la selección sobreviven a recargar la página (sin los archivos locales)", async () => {
    const { lab, store } = await setup(fakeServer().fetcher);
    lab.select({ kind: "emitter", zoneId: "zona-a", soundId: "rio-pradera" });
    lab.editSound("zona-a", "rio-pradera", { ...lab.savedSound("zona-a", "rio-pradera")!, volume: 0.66 } as MapSound);
    lab.editSound("zona-a", "con-archivo", { ...newSound("point", "local:1", { x: 5, y: 5 }) });
    const saved = JSON.parse(store.data.get("bitacora:audio-lab:v1") as string);
    expect(saved.drafts.sounds["zona-a/rio-pradera"].volume).toBe(0.66);
    expect(saved.drafts.sounds["zona-a/con-archivo"]).toBeUndefined(); // un archivo local no sobrevive a una recarga
    expect(saved.selection).toEqual({ kind: "emitter", zoneId: "zona-a", soundId: "rio-pradera" });
  });

  it("archivos de prueba: rechaza formatos y tamaños, y acepta uno válido con su duración", async () => {
    const { lab } = await setup(fakeServer().fetcher);
    await lab.addFiles([new File([new Uint8Array(10)], "malo.flac")]);
    expect(lab.getState().notice).toContain("formato no admitido");
    await lab.addFiles([new File([new Uint8Array(AUDIO_LAB_LIMITS.maxFileBytes + 1)], "grande.wav")]);
    expect(lab.getState().notice).toContain("el máximo es 8 MB");
    await lab.addFiles([new File([new Uint8Array(2000)], "bueno.wav")]);
    expect(lab.getState().files).toHaveLength(1);
    expect(lab.getState().files[0]).toMatchObject({ name: "bueno.wav", format: "wav", durationSeconds: 1 });
  });

  it("la última selección gana: una decodificación lenta de una selección anterior se descarta y libera su memoria", async () => {
    const { lab, h } = await setup(fakeServer().fetcher);
    const backend = h.backend as FakeBackend;
    const original = backend.loadData.bind(backend);
    const gates: Array<() => void> = [];
    backend.loadData = async (key: string, data: ArrayBuffer): Promise<LoadedSound> => {
      await new Promise<void>((r) => gates.push(r));
      return original(key, data);
    };
    const first = lab.addFiles([new File([new Uint8Array(100)], "lento.wav")]);
    await flush();
    const second = lab.addFiles([new File([new Uint8Array(200)], "nuevo.wav")]);
    await flush();
    gates.splice(0).forEach((g) => g());
    await Promise.all([first, second]);
    expect(lab.getState().files.map((f) => f.name)).toEqual(["nuevo.wav"]);
    expect([...backend.loaded.keys()].filter((k) => k.startsWith("local:"))).toHaveLength(1);
  });

  it("la memoria de prueba tiene tope: descarta archivos sin uso y se niega a descartar uno que usa un ajuste", async () => {
    const { lab, h } = await setup(fakeServer().fetcher);
    const backend = h.backend as FakeBackend;
    backend.loadData = async (key: string): Promise<LoadedSound> => {
      backend.loaded.set(key, 40 * 1024 * 1024);
      return { key, durationSeconds: 1, bytes: 40 * 1024 * 1024 };
    };
    await lab.addFiles([new File([new Uint8Array(10)], "uno.wav")]);
    await lab.addFiles([new File([new Uint8Array(10)], "dos.wav")]);
    expect(lab.getState().files.map((f) => f.name)).toEqual(["dos.wav"]); // 40 + 40 MB no caben en 64: el viejo sin uso se libera
    lab.editSound("zona-a", "rio-pradera", { ...lab.savedSound("zona-a", "rio-pradera")!, assetId: "local:2" } as MapSound);
    await lab.addFiles([new File([new Uint8Array(10)], "tres.wav")]);
    expect(lab.getState().files.map((f) => f.name)).toEqual(["dos.wav"]); // lo usa un ajuste: no se descarta
    expect(lab.getState().notice).toContain("no cabe");
    lab.removeFile("2");
    expect(lab.getState().notice).toContain("lo usa un ajuste");
  });

  it("exportar e importar: el paquete devuelve los mismos borradores (con sus archivos)", async () => {
    const a = await setup(fakeServer().fetcher);
    await a.lab.opened();
    await a.lab.addFiles([new File([new Uint8Array([9, 8, 7, 6])], "mio.wav")]);
    a.lab.editSound("zona-a", "rio-pradera", { ...a.lab.savedSound("zona-a", "rio-pradera")!, assetId: "local:1", volume: 0.12 } as MapSound);
    a.lab.editPreset("ui.open", { assetId: "audio.sfx.test-ui-confirm", volume: 0.4, rate: 1 });
    const out = a.lab.exportText();
    expect("error" in out).toBe(false);
    if ("error" in out) return;
    expect(out.name).toMatch(/^ajustes-sonidos-.*\.json$/);
    const b = await setup(fakeServer().fetcher);
    await b.lab.importText(out.text);
    expect(b.lab.soundOf("zona-a", "rio-pradera")).toMatchObject({ volume: 0.12 });
    expect(b.lab.getState().files).toHaveLength(1);
    expect(isLocalAssetId(b.lab.soundOf("zona-a", "rio-pradera")!.assetId)).toBe(true);
    expect(b.lab.presetOf("ui.open")?.volume).toBe(0.4);
    await b.lab.importText("esto no es un paquete");
    expect(b.lab.getState().notice).toContain("No se pudo importar");
  });
});

describe("la música en el laboratorio (AC-98)", () => {
  const musicOf = (id: string) => ({ id, url: `/${id}.mp3`, title: id, artist: "X" });
  /** Un reproductor de música de mentira: anota la configuración que recibe y lo que se le pide. */
  function fakePlayer() {
    const calls: string[] = [];
    let options: MusicOptions | null = null;
    let track: string | null = null;
    const player = {
      reconfigure: (o: MusicOptions) => { options = o; calls.push(`reconfigure:${o.tracks.map((t) => t.id).join(",")}|${o.order}|${o.volume}|${o.crossfadeMs}`); },
      jumpTo: (i: number) => { track = options?.tracks[i]?.id ?? null; calls.push(`jumpTo:${i}`); return track !== null; },
      skip: () => { calls.push("skip"); return true; },
      seekNearEnd: (s: number) => { calls.push(`seekNearEnd:${s}`); return true; },
      dispose: () => calls.push("dispose"),
      start: () => calls.push("start"),
      setSessionGain: (g: number) => calls.push(`gain:${g}`),
      getState: () => ({ status: "playing" as const, muted: false, track: track ? musicOf(track) : null, failed: [] as string[] }),
      progress: () => (track ? { track: musicOf(track), timeSeconds: 12, durationSeconds: 100 } : null),
    };
    return { player: player as unknown as MusicPlayer, calls, init: (o: MusicOptions) => { options = o; }, get options() { return options; } };
  }
  const blobs = () => {
    const revoked: string[] = [];
    let n = 0;
    return { revoked, api: { create: (_d: ArrayBuffer, name: string) => `blob:${name}:${++n}`, revoke: (u: string) => void revoked.push(u), probe: async () => 20 } };
  };
  async function setup(over: { fetcher?: typeof fetch; main?: MusicPlayer | null } = {}) {
    const h = await harness();
    h.svc.setZone("zona-a", config.maps["zona-a"].sounds, 1);
    const fake = fakePlayer();
    const mainFake = fakePlayer();
    const b = blobs();
    const bridge = new GameBridge();
    const lab = new AudioLabController({
      sfx: h.svc, music: over.main === undefined ? mainFake.player : over.main, config, assets: registry, controls: new ControlReasons(bridge), fetcher: over.fetcher,
      storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }, musicCreate: (o) => { fake.init(o); return fake.player; }, blobs: b.api,
    });
    return { lab, h, fake, main: mainFake, blobs: b };
  }
  const saved = config.audio.music;
  const [A, B, C] = saved.tracks;
  const file = (name: string, size = 1000) => new File([new Uint8Array(size)], name);

  it("editar la música crea un borrador que se compara con lo guardado, sin tocar el disco", async () => {
    const { lab } = await setup();
    expect(lab.musicNow()).toEqual(saved);
    lab.editMusic({ volume: 0.9, rotation: "shuffle" });
    expect(lab.getState().drafts.music).toEqual({ volume: 0.9, rotation: "shuffle" });
    expect(lab.musicNow()).toMatchObject({ volume: 0.9, rotation: "shuffle", crossfadeMs: saved.crossfadeMs });
    expect(lab.dirty).toBe(true);
    lab.editMusic({ volume: saved.volume, rotation: saved.rotation }); // vuelve a lo guardado: ya no es borrador
    expect(lab.getState().drafts.music).toEqual({});
    expect(lab.dirty).toBe(false);
  });

  it("recorta lo imposible (volumen 0..1, fundido ≥ 0) y no admite una pista repetida", async () => {
    const { lab } = await setup();
    lab.editMusic({ volume: 4, crossfadeMs: -50 });
    expect(lab.musicNow()).toMatchObject({ volume: 1, crossfadeMs: 0 });
    lab.editMusic({ tracks: [A, A, B] });
    expect(lab.musicNow().tracks).toEqual([A, B]);
  });

  it("subir, bajar, quitar y añadir pistas cambia la lista; ya presente o fuera de rango no hace nada", async () => {
    const { lab } = await setup();
    lab.moveTrack(0, 1);
    expect(lab.musicNow().tracks).toEqual([B, A, C]);
    lab.moveTrack(0, -1); // ya es la primera
    expect(lab.musicNow().tracks).toEqual([B, A, C]);
    lab.removeTrack(1);
    expect(lab.musicNow().tracks).toEqual([B, C]);
    lab.removeTrack(9);
    lab.addTrack(C); // ya está
    expect(lab.musicNow().tracks).toEqual([B, C]);
    lab.addTrack(A);
    expect(lab.musicNow().tracks).toEqual([B, C, A]);
    lab.reset({ kind: "music" });
    expect(lab.musicNow()).toEqual(saved);
  });

  it("el límite del fundido sale de la pista más corta (menos de la mitad), también con una pista local", async () => {
    const { lab } = await setup();
    const shortest = Math.min(...saved.tracks.map((id) => lab.trackLabel(id).durationSeconds ?? Infinity));
    expect(lab.crossfadeLimitMs()).toBe(Math.ceil((shortest * 1000) / 2) - 1);
    await lab.addMusicFiles([file("corta.mp3")]); // la prueba mide 20 s
    const key = lab.musicFiles()[0].key;
    lab.addTrack(localAssetId(key));
    expect(lab.crossfadeLimitMs()).toBe(Math.min(Math.ceil((shortest * 1000) / 2) - 1, 9999));
  });

  it("«Probar música» usa el reproductor de prueba con el borrador, calla la música real y «Detener» se la devuelve", async () => {
    const { lab, fake, main } = await setup();
    lab.editMusic({ volume: 0.9 });
    lab.playMusic(1);
    expect(fake.calls.at(-1)).toBe("jumpTo:1");
    expect(fake.options).toMatchObject({ volume: 0.9, order: saved.rotation });
    expect(lab.getState().music).toMatchObject({ previewing: true, trackId: B });
    expect(main.calls).toEqual(["gain:0"]); // la real solo calla (mezcla de sesión): no se reconfigura ni se silencia al probar
    lab.editMusic({ volume: 0.1, tracks: [C, B] }); // lo que suena sigue el borrador en vivo
    expect(fake.calls.at(-1)).toMatch(/^reconfigure:.*\|0\.1\|/);
    lab.fadeTestMusic();
    expect(fake.calls.at(-1)).toBe(`seekNearEnd:${saved.crossfadeMs / 1000 + 4}`);
    lab.skipMusic();
    expect(fake.calls.at(-1)).toBe("skip");
    lab.stopMusic();
    expect(fake.calls.at(-1)).toBe("dispose");
    expect(lab.getState().music.previewing).toBe(false);
    expect(main.calls).toEqual(["gain:0", "gain:1"]); // y al detener recupera su volumen
  });

  it("respeta el silencio global y la pestaña oculta: no suena y se explica", async () => {
    const { lab, h, fake } = await setup();
    h.svc.setMuted(true);
    lab.playMusic();
    expect(fake.calls).toEqual([]);
    expect(lab.getState().notice).toContain("silenciado");
    h.svc.setMuted(false);
    h.setHidden(true);
    lab.playMusic();
    expect(fake.calls).toEqual([]);
    expect(lab.getState().notice).toContain("segundo plano");
  });

  it("«Aplicar a esta sesión» reconfigura la música real; desactivarla la detiene; sin reproductor real se explica", async () => {
    const a = await setup();
    a.lab.editMusic({ volume: 0.2, crossfadeMs: 800, tracks: [C, A] });
    a.lab.apply();
    expect(a.main.calls.at(-1)).toBe(`reconfigure:${C},${A}|${saved.rotation}|0.2|800`);
    a.lab.editMusic({ active: false });
    a.lab.apply();
    expect(a.main.calls.at(-1)).toBe("dispose");
    a.lab.reset({ kind: "music" });
    expect(a.main.calls.at(-1)).toMatch(/^reconfigure:/); // vuelve a lo guardado
    const none = await setup({ main: null });
    none.lab.editMusic({ volume: 0.2 });
    none.lab.apply();
    expect(none.lab.getState().notice).toContain("guarda el ajuste y recarga");
    none.lab.editMusic({ active: false });
    none.lab.editMusic({ active: true, volume: 0.3 });
    none.lab.apply(); // sin reproductor real: no revienta
    expect(none.main.calls).toEqual([]);
  });

  it("los archivos de música: formato, tamaño, duración, memoria y «gana la última»", async () => {
    const { lab, blobs: b } = await setup();
    await lab.addMusicFiles([file("malo.flac")]);
    expect(lab.getState().notice).toContain("formato no admitido");
    await lab.addMusicFiles([file("enorme.mp3", AUDIO_LAB_LIMITS.maxMusicFileBytes + 1)]);
    expect(lab.getState().notice).toContain("el máximo para una pista de música");
    await lab.addMusicFiles([file("buena.mp3", 5000)]);
    const f = lab.musicFiles()[0];
    expect(f).toMatchObject({ name: "buena.mp3", kind: "music", durationSeconds: 20, sizeBytes: 5000, credit: { title: "buena", verified: false, license: "Por confirmar" } });
    expect(f.url).toMatch(/^blob:/);
    // Quitar libera su dirección temporal; si la usa la lista, no se puede quitar
    lab.addTrack(localAssetId(f.key));
    lab.removeFile(f.key);
    expect(lab.musicFiles()).toHaveLength(1);
    expect(lab.getState().notice).toContain("lo usa un ajuste");
    lab.removeTrack(lab.musicNow().tracks.length - 1);
    lab.removeFile(f.key);
    expect(lab.musicFiles()).toHaveLength(0);
    expect(b.revoked).toContain(f.url);
  });

  it("la memoria de las pistas locales tiene tope de archivos y descarta la que ningún borrador usa", async () => {
    const { lab, blobs: b } = await setup();
    for (let i = 1; i <= 4; i++) await lab.addMusicFiles([file(`p${i}.mp3`)]);
    expect(lab.musicFiles().map((f) => f.name)).toEqual(["p1.mp3", "p2.mp3", "p3.mp3", "p4.mp3"]);
    lab.addTrack(localAssetId(lab.musicFiles()[0].key)); // p1 la usa la lista
    await lab.addMusicFiles([file("p5.mp3")]);
    expect(lab.musicFiles().map((f) => f.name)).toEqual(["p1.mp3", "p3.mp3", "p4.mp3", "p5.mp3"]); // se descartó la más vieja sin uso (p2)
    expect(b.revoked).toHaveLength(1);
    for (const f of lab.musicFiles().slice(1)) lab.addTrack(localAssetId(f.key));
    await lab.addMusicFiles([file("p6.mp3")]);
    expect(lab.getState().notice).toContain("No cabe");
    expect(lab.musicFiles()).toHaveLength(4);
  });

  it("la última selección gana: una pista que tarda en leerse y llega tarde se descarta y libera su dirección", async () => {
    const h = await harness();
    const gates: Array<() => void> = [];
    const b = blobs();
    const lab = new AudioLabController({
      sfx: h.svc, music: null, config, assets: registry, controls: new ControlReasons(new GameBridge()), storage: null, musicCreate: () => fakePlayer().player,
      blobs: { ...b.api, probe: () => new Promise<number>((r) => gates.push(() => r(15))) },
    });
    const first = lab.addMusicFiles([file("lenta.mp3")]);
    await flush();
    const second = lab.addMusicFiles([file("nueva.mp3")]);
    await flush();
    gates.splice(0).forEach((g) => g());
    await Promise.all([first, second]);
    expect(lab.musicFiles().map((f) => f.name)).toEqual(["nueva.mp3"]);
    expect(b.revoked).toHaveLength(1);
  });

  it("el crédito de una pista local se edita y se guarda con ella (verificada solo si se marca)", async () => {
    const server = fakeJsonServer();
    const { lab } = await setup({ fetcher: server.fetcher });
    await lab.addMusicFiles([file("mi.mp3")]);
    const key = lab.musicFiles()[0].key;
    lab.editMusicCredit(key, { title: "Mi canción", artist: "Vanessa", license: "CC0", attribution: "Mi canción · Vanessa · CC0", verified: true });
    expect(lab.musicFiles()[0]).toMatchObject({ label: "Música: Mi canción", credit: { title: "Mi canción", artist: "Vanessa", verified: true } });
    lab.addTrack(localAssetId(key));
    await lab.opened();
    await lab.save({ kind: "music" });
    const body = server.calls.find((c) => c.url.endsWith("/save"))!.body as { assets: Array<{ kind: string; credit: { title: string; verified: boolean }; name: string }>; changes: Array<{ type: string; music: { tracks: string[] } }> };
    expect(body.assets).toHaveLength(1);
    expect(body.assets[0]).toMatchObject({ kind: "music", name: "mi.mp3", credit: { title: "Mi canción", verified: true } });
    expect(body.changes[0].music.tracks.at(-1)).toBe(localAssetId(key));
    expect(lab.getState().drafts.music).toEqual({}); // guardado: deja de ser borrador
  });

  it("guardar la música manda solo ese cambio (con las huellas vistas); un conflicto conserva el borrador", async () => {
    const server = fakeJsonServer((req) => (req.changes[0]?.type === "music" ? { status: 409, body: { ok: false, reason: "conflict", errors: ["cambió en el disco"], changed: ["x"] } } : null));
    const { lab } = await setup({ fetcher: server.fetcher });
    await lab.opened();
    expect(lab.canSave({ kind: "music" })).toContain("No hay cambios");
    lab.editMusic({ volume: 0.2 });
    expect(lab.canSave({ kind: "music" })).toBeNull();
    await lab.save({ kind: "music" });
    const sent = server.calls.find((c) => c.url.endsWith("/save"))!.body as { changes: Array<{ type: string; music: unknown }>; assets: unknown[] };
    expect(sent.changes).toEqual([{ type: "music", music: { volume: 0.2 } }]);
    expect(sent.assets).toEqual([]);
    expect(lab.getState().save).toMatchObject({ status: "error", messages: ["cambió en el disco"] });
    expect(lab.getState().drafts.music).toEqual({ volume: 0.2 });
  });

  it("cerrar el panel detiene la prueba y devuelve la música real; exportar e importar llevan la música y sus archivos", async () => {
    const a = await setup();
    await a.lab.opened();
    await a.lab.addMusicFiles([file("viaje.ogg", 4000)]);
    a.lab.editMusicCredit(a.lab.musicFiles()[0].key, { title: "Viaje", artist: "Yo" });
    a.lab.addTrack(localAssetId(a.lab.musicFiles()[0].key));
    a.lab.editMusic({ volume: 0.15 });
    a.lab.playMusic(0);
    a.lab.closed();
    expect(a.fake.calls.at(-1)).toBe("dispose");
    const out = a.lab.exportText();
    expect("error" in out).toBe(false);
    if ("error" in out) return;
    const pkg = JSON.parse(out.text) as { assets: Array<{ kind: string; credit: { title: string } }>; changes: Array<{ type: string; music: { tracks: string[]; volume: number } }> };
    expect(pkg.assets[0]).toMatchObject({ kind: "music", credit: { title: "Viaje" } });
    const b = await setup();
    await b.lab.importText(out.text);
    expect(b.lab.musicFiles()).toHaveLength(1);
    expect(b.lab.musicFiles()[0].credit).toMatchObject({ title: "Viaje", artist: "Yo" });
    expect(b.lab.musicNow().volume).toBe(0.15);
    expect(b.lab.musicNow().tracks.at(-1)).toBe(localAssetId(b.lab.musicFiles()[0].key));
  });

  it("la prueba y el fundido sin reproductor no hacen nada y lo explican", async () => {
    const { lab } = await setup();
    lab.skipMusic();
    expect(lab.getState().notice).toContain("Probar música");
    lab.fadeTestMusic();
    expect(lab.getState().notice).toContain("Probar música");
    lab.editMusic({ tracks: [] });
    lab.playMusic();
    expect(lab.getState().notice).toContain("ninguna pista");
  });

  /** Un servidor de guardado de mentira: anota las llamadas y puede responder con un error a una solicitud. */
  function fakeJsonServer(intercept: (req: { changes: Array<{ type: string }> }) => { status: number; body: unknown } | null = () => null) {
    const calls: Array<{ url: string; body?: unknown }> = [];
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const fetcher = (async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, body });
      if (String(url).endsWith("/state")) return json({ ok: true, versions: BASE, zones: ["zona-a", "zona-b"] });
      const hijack = intercept(body);
      if (hijack) return json(hijack.body, hijack.status);
      return json({ ok: true, versions: { ...BASE, config: "nueva" }, saved: ["audio.music: guardada"], assets: {}, warnings: [] });
    }) as unknown as typeof fetch;
    return { fetcher, calls };
  }
});
