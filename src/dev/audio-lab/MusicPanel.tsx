import { useId, useRef, useState, type DragEvent } from "react";
import type { MusicCredit } from "../../config/types";
import type { AudioLabController, LabState } from "./controller";
import { localAssetId } from "./draft";
import { CheckField, NumberField, RangeField, SelectField, TextField } from "./fields";

/**
 * La pestaña «Música» del laboratorio de sonidos (SPEC 6.5): escuchar y ajustar la música de fondo —la lista de pistas, el orden, el volumen
 * y el fundido— y guardarla en `audio.music`; también se pueden probar y añadir pistas de archivos propios, cada una con su crédito.
 */

const pct = (n: number) => `${Math.round(n * 100)} %`;
const clock = (s: number | null | undefined) => (s === null || s === undefined || !Number.isFinite(s) ? "–:––" : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`);
const MB = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

export function MusicPanel({ lab, state }: { lab: AudioLabController; state: LabState }) {
  const cfg = lab.musicNow();
  const m = state.music;
  const isDraft = Object.keys(state.drafts.music).length > 0;
  const limit = lab.crossfadeLimitMs();
  const reason = lab.canSave({ kind: "music" });
  const addable = lab.musicCatalog().filter((c) => !cfg.tracks.includes(c.id));
  const [pick, setPick] = useState("");
  const files = lab.musicFiles();
  const unused = files.filter((f) => !cfg.tracks.includes(localAssetId(f.key)));
  const input = useRef<HTMLInputElement | null>(null);
  const [over, setOver] = useState(false);
  const noteId = useId();
  const choose = (list: FileList | null) => {
    if (list && list.length) void lab.addMusicFiles([...list]);
    if (input.current) input.current.value = "";
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    choose(e.dataTransfer.files);
  };
  const tooLong = limit !== null && cfg.crossfadeMs > limit;

  return (
    <div className="lab-music">
      <section className="lab-editor" aria-label="Música de fondo">
        <h3>Música de fondo{isDraft ? <span className="lab-tag">sin guardar</span> : null}</h3>
        <p className="lab-meta">audio.music en bitacora.json · la música sigue el botón «Sonido» y la pausa de la pestaña oculta.</p>

        <p className="lab-music-now" role="status" aria-live="off" data-status={m.status}>
          {m.previewing
            ? `${m.status === "playing" ? "▶" : m.status === "error" ? "✖" : "…"} ${m.title || "cargando"}${m.artist ? ` — ${m.artist}` : ""} · ${clock(m.timeSeconds)} / ${clock(m.durationSeconds)}`
            : "Sin prueba en marcha: la música real del juego sigue como esté en el proyecto."}
        </p>
        {m.failed.length ? <p className="lab-hint" role="alert">No se pudo reproducir: {m.failed.join(", ")}.</p> : null}
        <div className="lab-actions" role="group" aria-label="Probar la música">
          <button type="button" className="lab-btn lab-btn--primary" onClick={() => lab.playMusic(0)} disabled={cfg.tracks.length === 0}>Probar música</button>
          <button type="button" className="lab-btn" onClick={() => lab.skipMusic()} disabled={!m.previewing}>Siguiente pista</button>
          <button type="button" className="lab-btn" onClick={() => lab.fadeTestMusic()} disabled={!m.previewing || cfg.tracks.length < 2}>Probar el fundido</button>
          <button type="button" className="lab-btn" onClick={() => lab.stopMusic()} disabled={!m.previewing}>Detener</button>
        </div>

        <CheckField label="Música activa" checked={cfg.active} onChange={(active) => lab.editMusic({ active })} hint="Apagada, el juego no reproduce música (los efectos siguen)." />
        <SelectField label="Orden de las pistas" value={cfg.rotation} onChange={(rotation) => lab.editMusic({ rotation: rotation === "shuffle" ? "shuffle" : "sequential" })}>
          <option value="sequential">En el orden de la lista</option>
          <option value="shuffle">Al azar (sin repetir la que acaba de sonar)</option>
        </SelectField>
        <RangeField label="Volumen" value={cfg.volume} min={0} max={1} step={0.01} onChange={(volume) => lab.editMusic({ volume })} format={pct} />
        <NumberField
          label="Fundido entre pistas"
          unit="ms"
          value={cfg.crossfadeMs}
          min={0}
          step={100}
          onChange={(crossfadeMs) => lab.editMusic({ crossfadeMs })}
          hint={limit === null ? "Debe ser menor que la mitad de la pista más corta." : `Máximo ${limit} ms: menos de la mitad de la pista más corta (${clock(lab.musicNow().tracks.map((t) => lab.trackLabel(t).durationSeconds ?? Infinity).reduce((a, b) => Math.min(a, b), Infinity))}).`}
        />
        {tooLong ? <p className="lab-warn" role="alert">El fundido ({cfg.crossfadeMs} ms) es mayor que el máximo ({limit} ms): el proyecto no lo aceptará.</p> : null}

        <h4 className="lab-h4" id={`${noteId}-list`}>Pistas ({cfg.tracks.length})</h4>
        {cfg.tracks.length === 0 ? <p className="lab-empty">La lista está vacía: con la música activa el proyecto exige al menos una pista.</p> : null}
        <ol className="lab-tracks" aria-labelledby={`${noteId}-list`}>
          {cfg.tracks.map((id, i) => {
            const t = lab.trackLabel(id);
            const current = m.previewing && m.trackId === id;
            return (
              <li key={id} className={current ? "is-current" : undefined}>
                <div className="lab-track-info">
                  <strong>{i + 1}. {t.title}</strong>
                  <span className="lab-meta">
                    {t.artist ? `${t.artist} · ` : ""}{clock(t.durationSeconds)}{t.local ? " · archivo local (sin guardar)" : ""}{t.missing ? " · no existe en el catálogo" : ""}{m.failed.includes(id) ? " · falló al reproducirse" : ""}{current ? " · sonando" : ""}
                  </span>
                </div>
                <div className="lab-actions">
                  <button type="button" className="lab-btn" onClick={() => lab.playMusic(i)} aria-label={`Probar desde «${t.title}»`}>Probar</button>
                  <button type="button" className="lab-btn" onClick={() => lab.moveTrack(i, -1)} disabled={i === 0} aria-label={`Subir «${t.title}»`}>↑</button>
                  <button type="button" className="lab-btn" onClick={() => lab.moveTrack(i, 1)} disabled={i === cfg.tracks.length - 1} aria-label={`Bajar «${t.title}»`}>↓</button>
                  <button type="button" className="lab-btn" onClick={() => lab.removeTrack(i)} aria-label={`Quitar «${t.title}» de la lista`}>Quitar</button>
                </div>
              </li>
            );
          })}
        </ol>

        <div className="lab-row lab-row--add">
          <SelectField label="Añadir una pista del catálogo" value={pick} onChange={setPick}>
            <option value="">(elige una)</option>
            {addable.map((c) => <option key={c.id} value={c.id}>{c.label}{c.durationSeconds ? ` · ${clock(c.durationSeconds)}` : ""}</option>)}
          </SelectField>
          <button type="button" className="lab-btn" disabled={!pick} onClick={() => { lab.addTrack(pick); setPick(""); }}>Añadir</button>
        </div>

        <div className="lab-actions" role="group" aria-label="Guardar la música">
          <button type="button" className="lab-btn" onClick={() => lab.reset({ kind: "music" })} disabled={!isDraft}>Restablecer</button>
          <button type="button" className="lab-btn" onClick={() => lab.apply()} disabled={!lab.dirty}>Aplicar a esta sesión</button>
          <button type="button" className="lab-btn" onClick={() => void lab.save({ kind: "music" }, true)} disabled={!!reason}>Comprobar</button>
          <button type="button" className="lab-btn lab-btn--primary" onClick={() => void lab.save({ kind: "music" })} disabled={!!reason}>Guardar en el proyecto</button>
        </div>
        {reason ? <p className="lab-hint">{reason}</p> : null}
      </section>

      <section className="lab-editor" aria-label="Pistas de archivos propios">
        <h3>Pistas de tus archivos</h3>
        <div
          className={`lab-drop${over ? " is-over" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
        >
          <p>Suelta o elige un WAV, MP3, OGG o M4A (máx. 12 MB y 20 min):</p>
          <input ref={input} id="lab-music-input" type="file" accept=".wav,.mp3,.ogg,.m4a,audio/*" multiple onChange={(e) => choose(e.target.files)} aria-label="Elegir pistas de música de prueba" />
          <p className="lab-hint">Se oyen desde la memoria de la pestaña ({files.length} de 4 archivos, {MB(files.reduce((n, f) => n + f.sizeBytes, 0))}). Solo entran al proyecto si guardas una lista que las usa, con el crédito que escribas aquí.</p>
        </div>
        {files.length === 0 ? <p className="lab-empty">Aún no hay pistas de archivos propios.</p> : null}
        <ul className="lab-filelist">
          {files.map((f) => {
            const credit = f.credit as MusicCredit;
            const inList = cfg.tracks.includes(localAssetId(f.key));
            return (
              <li key={f.key}>
                <div>
                  <strong>{f.name}</strong>
                  <span className="lab-meta"> · {f.format.toUpperCase()} · {clock(f.durationSeconds)} · {MB(f.sizeBytes)}{inList ? " · en la lista" : ""}</span>
                </div>
                <TextField label="Título" value={credit.title} onChange={(title) => lab.editMusicCredit(f.key, { title })} />
                <TextField label="Autor" value={credit.artist} onChange={(artist) => lab.editMusicCredit(f.key, { artist })} />
                <TextField label="Licencia" value={credit.license} onChange={(license) => lab.editMusicCredit(f.key, { license })} />
                <TextField label="Enlace de origen" value={credit.sourceUrl ?? ""} onChange={(sourceUrl) => lab.editMusicCredit(f.key, { sourceUrl })} />
                <TextField label="Texto de atribución" value={credit.attribution ?? ""} onChange={(attribution) => lab.editMusicCredit(f.key, { attribution })} />
                <CheckField
                  label="Licencia verificada"
                  checked={credit.verified}
                  onChange={(verified) => lab.editMusicCredit(f.key, { verified })}
                  hint="Márcala solo si confirmaste la licencia y escribiste su atribución. Sin verificar, la entrega final queda bloqueada (se avisa al validar)."
                />
                <div className="lab-actions">
                  <button type="button" className="lab-btn lab-btn--primary" onClick={() => lab.addTrack(localAssetId(f.key))} disabled={inList}>Añadir a la lista</button>
                  <button type="button" className="lab-btn" onClick={() => lab.removeFile(f.key)} disabled={inList}>Quitar</button>
                </div>
              </li>
            );
          })}
        </ul>
        {unused.length ? <p className="lab-hint">Las pistas que no están en la lista no se guardan.</p> : null}
      </section>
    </div>
  );
}
