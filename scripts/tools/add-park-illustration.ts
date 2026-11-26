// Integra en public/assets, SIN alterar ninguna entrada existente, la ilustración de la Bitácora de aprendizajes para «El Parque de
// la Conservación» (apr-g): el oso hormiguero y la guacamaya en la selva, generada aparte a partir de una descripción y entregada como
// JPG con fondo blanco. Herramienta de integración, fuera del build. Es idempotente: si el ID ya existe, aborta.
//
// Quita el fondo con scripts/lib/whiteBackground.ts (relleno desde los bordes, sin tocar los blancos del dibujo, como las flores) y,
// a diferencia de la insignia, con una franja suave: la neblina clara de arriba se fundía con el blanco y, sin ella, quedaría cortada
// en seco. El original no se copia a public/assets (se publicaría sin que nada lo use): su sha256 queda en la nota del manifiesto.
//
// Uso:  npx tsx scripts/tools/add-park-illustration.ts RUTA_DE_LA_IMAGEN
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import sharp from "sharp";
import type { AssetEntry } from "../../src/config/types";
import { addAssetEntries } from "../lib/audio-lab/manifestText";
import { removeWhiteBackground } from "../lib/whiteBackground";

const ROOT = "public/assets";
const ASSET_ID = "ui.journal-panel.learning-conservation-park";
const PNG_REL = "ui/journal-panel/illustrations/learning-conservation-park.png";
/** Anchura (px) de la transición suave entre la neblina y lo transparente. */
const SOFT_BAND = 24;

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

async function main(source: string) {
  const manifestPath = join(ROOT, "assets.json");
  const manifestText = readFileSync(manifestPath, "utf8");
  const manifest = JSON.parse(manifestText);
  if (manifest.assets[ASSET_ID]) throw new Error(`«${ASSET_ID}» ya está en assets.json: nada que hacer.`);
  if (existsSync(join(ROOT, PNG_REL))) throw new Error(`${PNG_REL} ya existe: no se sobrescribe`);
  // Las demás ilustraciones del kit: se copian su presentación recomendada y su grupo para que esta se muestre igual.
  const sibling = manifest.assets["ui.journal-panel.learning-plants-origin"] as AssetEntry;

  const { data, info } = await sharp(source).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const bounds = removeWhiteBackground(data, w, h, { softBand: SOFT_BAND });
  const pngPath = join(ROOT, PNG_REL);
  await sharp(data, { raw: { width: w, height: h, channels: 4 } }).png({ compressionLevel: 9 }).toFile(pngPath);

  const entry = {
    path: PNG_REL, type: "image", format: "png", category: "ui",
    label: "Panel de aprendizajes · ilustración: learning-conservation-park (oso hormiguero y guacamaya en la selva)",
    kind: "journal-panel-part", group: sibling.group,
    width: w, height: h, hasAlphaChannel: true, transparent: true, sizeBytes: statSync(pngPath).size, sha256: sha256(pngPath),
    originalPath: "imagen generada a partir de su descripción (JPG con fondo blanco)",
    contentBounds: bounds,
    recommendedDisplay: sibling.recommendedDisplay,
  } as AssetEntry;
  const note = `Añadida la ilustración del Parque de la Conservación para la Bitácora de aprendizajes (scripts/tools/add-park-illustration.ts): fondo blanco quitado con un relleno desde los bordes y una franja suave de ${SOFT_BAND} px del JPG original (${basename(source)}, sha256 ${sha256(source)}). Las entradas anteriores no se modificaron.`;
  // Por texto: añade la entrada al final de `assets` y pone al día contadores y notas sin tocar nada más del archivo.
  const out = addAssetEntries(manifestText, [[ASSET_ID, entry]], note);
  const parsed = JSON.parse(out);
  const { [ASSET_ID]: added, ...rest } = parsed.assets;
  if (JSON.stringify(rest) !== JSON.stringify(manifest.assets) || !added) throw new Error("se alteró una entrada existente");
  writeFileSync(manifestPath, out);
  console.log(`${PNG_REL}: ${w}×${h}, contenido ${JSON.stringify(bounds)}; assets.json: ${parsed.assetCount} entradas`);
}

const source = process.argv[2];
if (!source) {
  console.error("Uso: npx tsx scripts/tools/add-park-illustration.ts RUTA_DE_LA_IMAGEN");
  process.exit(1);
}
main(source).catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
