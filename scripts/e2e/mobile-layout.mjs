// E2E de la composición en móviles reales (iPhone con la barra del navegador: 393 × 664; Android pequeño: 360 × 640; 320 × 568): la
// cápsula de avance no pisa su borde, el índice de la Bitácora se desplaza entero con el pie siempre a la vista, el botón de cerrar de la
// colección queda junto al título y nada se sale por los lados. Mide cajas (no hay referencia de píxeles).
// Uso: node scripts/e2e/mobile-layout.mjs
import { configJson, harness } from "./helpers.mjs";

const { open, check, finish } = await harness();
const KEY = `bitacora:progress:v3:${configJson.contentSetId}:${configJson.mode}`;
const DONE = { contentRevision: 1, readSectionIds: ["learning", "reflection", "lived"], completedAt: "2026-09-30T10:00:00.000Z" };
const progress = (n) => ({ [KEY]: JSON.stringify({ schemaVersion: 3, contentSetId: configJson.contentSetId, mode: configJson.mode, currentZoneId: "zona-a", player: { x: 200, y: 1030 }, checkpoints: {}, entries: Object.fromEntries(configJson.route.map((id, i) => [id, i < n ? DONE : { contentRevision: 1, readSectionIds: [] }])) }) });
const box = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; }, sel);
/** ¿Todo el contenido de la cápsula cae dentro de su caja, sin tocar el borde decorativo (el ancho del borde es el de la imagen)? */
const pillFits = (page, sel) => page.evaluate((s) => {
  const pill = document.querySelector(s);
  const r = pill.getBoundingClientRect();
  const border = parseFloat(getComputedStyle(pill).borderLeftWidth);
  const kids = [...pill.querySelectorAll("span, div, img")].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0);
  const left = Math.min(...kids.map((b) => b.left));
  const right = Math.max(...kids.map((b) => b.right));
  return { ok: left >= r.left + border - 0.5 && right <= r.right - border + 0.5, left: Math.round(left - r.left), right: Math.round(r.right - right), border: Math.round(border) };
}, sel);
const noSideOverflow = (page) => page.evaluate(() => [...document.querySelectorAll(".jp-dialog, .bpk-dialog, .prs-panel, .prs-cover")].every((e) => e.scrollWidth <= e.clientWidth + 1));

try {
  for (const vp of [{ width: 393, height: 664 }, { width: 360, height: 640 }, { width: 320, height: 568 }]) {
    const tag = `${vp.width}×${vp.height}`;
    const t = await open({ viewport: vp, seed: progress(2) });
    check(`ML-1 (${tag}): la frase y el texto de bienvenida de la portada usan la misma letra que el resto (Nunito)`, /^"?Nunito/.test(await t.page.evaluate(() => getComputedStyle(document.querySelector(".prs-intro")).fontFamily)));
    check(`ML-2 (${tag}): la portada no se sale por los lados`, await noSideOverflow(t.page));
    await t.start();
    await t.page.getByRole("button", { name: "Bitácora" }).click();
    await t.page.waitForTimeout(500);

    const fit = await pillFits(t.page, ".jp-progress");
    check(`ML-3 (${tag}): "2 de 7 completados" y sus cuadritos quedan dentro de la cápsula, sin pisar el borde`, fit.ok, JSON.stringify(fit));
    check(`ML-4 (${tag}): el índice no se sale por los lados`, await noSideOverflow(t.page));

    const dlg = await t.page.evaluate(() => { const d = document.querySelector(".jp-dialog--index"); const s = document.querySelector(".jp-scroll"); return { scrolls: d.scrollHeight > d.clientHeight, innerScroll: getComputedStyle(s).overflowY, view: innerHeight }; });
    check(`ML-5 (${tag}): el índice se desplaza entero (no hay una ventanita de lista entre la cabecera y el pie)`, dlg.scrolls && dlg.innerScroll === "visible", JSON.stringify(dlg));

    const footer = () => box(t.page, ".jp-dialog--index .jp-footer .jp-action");
    const f0 = await footer();
    check(`ML-6 (${tag}): «Volver al mapa» está a la vista al abrir y mide al menos 44 px`, f0.b <= vp.height && f0.h >= 43.5, JSON.stringify(f0));
    await t.page.locator(".jp-dialog--index").evaluate((e) => (e.scrollTop = e.scrollHeight));
    await t.page.waitForTimeout(250);
    const f1 = await footer();
    check(`ML-7 (${tag}): y sigue a la vista al desplazarse hasta el final`, f1.b <= vp.height && Math.abs(f1.y - f0.y) < 2, JSON.stringify({ f0, f1 }));

    // Con el pie y la cabecera, queda sitio para ver una tarjeta casi entera (cabecera desplazada)
    await t.page.locator(".jp-dialog--index").evaluate((e) => (e.scrollTop = 0));
    const card = await t.page.evaluate(() => { const c = document.querySelector(".jp-card"); const f = document.querySelector(".jp-dialog--index .jp-footer"); const cr = c.getBoundingClientRect(); const fr = f.getBoundingClientRect(); return { cardH: Math.round(cr.height), visibleFooterTop: Math.round(fr.top), vh: innerHeight }; });
    await t.page.locator(".jp-card").first().scrollIntoViewIfNeeded();
    const room = await t.page.evaluate(() => { const c = document.querySelector(".jp-card").getBoundingClientRect(); const f = document.querySelector(".jp-dialog--index .jp-footer").getBoundingClientRect(); const d = document.querySelector(".jp-dialog--index").getBoundingClientRect(); return Math.round(f.top - Math.max(d.top, 0)); });
    check(`ML-8 (${tag}): entre el borde de arriba y el pie hay sitio para una tarjeta entera (${card.cardH} px)`, room >= card.cardH, JSON.stringify({ room, card }));

    // Abrir una tarjeta y volver: sin errores
    await t.page.keyboard.press("Escape");
    await t.page.waitForTimeout(300);

    // Colección de insignias
    await t.page.getByRole("button", { name: "Insignias" }).click();
    await t.page.waitForTimeout(500);
    const title = await box(t.page, ".bpk-header h1");
    const close = await box(t.page, ".bpk-header:not(.bpk-header--detail) .bpk-icon-button--close");
    check(`ML-9 (${tag}): en la colección el botón de cerrar queda arriba a la derecha, en la misma fila que el título`, close && title && close.y < title.b && close.r <= vp.width && close.x > title.x, JSON.stringify({ title, close }));
    const fit2 = await pillFits(t.page, ".bpk-progress");
    check(`ML-10 (${tag}): la cápsula "n de 7 obtenidas" queda dentro de su borde`, fit2.ok, JSON.stringify(fit2));
    check(`ML-11 (${tag}): la colección no se sale por los lados`, await noSideOverflow(t.page));
    await t.page.screenshot({ path: `/tmp/ml-${vp.width}x${vp.height}-badges.png` });
    await t.close();

    // Detalle de una insignia (la de un aprendizaje y la secreta de Rocky): los botones de volver y cerrar son cuadrados y caben en la fila
    // todo completado para que aparezca la insignia secreta de Rocky
    const all = await open({ viewport: vp, seed: progress(configJson.route.length) });
    await all.start();
    await all.page.getByRole("button", { name: "Insignias" }).click();
    await all.page.waitForTimeout(500);
    const details = [["la de un aprendizaje", () => all.page.locator(".bpk-card").first()], ["la secreta de Rocky", () => all.page.locator(".bpk-special").nth(1)]];
    for (const [name, pick] of details) {
      await pick().click();
      await all.page.waitForTimeout(400);
      const back = await box(all.page, ".bpk-header--detail .bpk-icon-button--back");
      const label = await box(all.page, ".bpk-header--detail .bpk-back-label");
      const closeBtn = await box(all.page, ".bpk-header--detail .bpk-icon-button--close");
      const square = (b) => b && b.w >= 40 && b.w <= 60 && Math.abs(b.w - b.h) <= 2;
      check(`ML-13 (${tag}): en el detalle de ${name}, los botones de volver y cerrar son cuadrados (≈ 46 px), no se estiran`, square(back) && square(closeBtn), JSON.stringify({ back, closeBtn }));
      check(`ML-14 (${tag}): y «Mi colección» queda entre los dos, en la misma fila, sin salirse`, label && back.r <= label.x + 1 && label.r <= closeBtn.x + 1 && Math.abs(back.y - closeBtn.y) <= 2 && closeBtn.r <= vp.width, JSON.stringify({ back, label, closeBtn }));
      await all.page.screenshot({ path: `/tmp/ml-${vp.width}x${vp.height}-detail-${name.includes("Rocky") ? "rocky" : "normal"}.png` });
      await all.page.getByRole("button", { name: "Mi colección", exact: true }).click();
      await all.page.waitForTimeout(300);
    }
    await all.page.keyboard.press("Escape");
    await all.page.waitForTimeout(300);

    // El lector: las tres pestañas (Resumen, Reflexión, Lo vivido) caben en sus botones, sin pisar el borde, el texto ni la marca de «leída»
    await all.page.getByRole("button", { name: "Bitácora" }).click();
    await all.page.waitForTimeout(400);
    await all.page.getByRole("button", { name: /^Volver a leer: Aprendizaje 1/ }).click();
    await all.page.waitForTimeout(500);
    const tabs = await all.page.evaluate(() => [...document.querySelectorAll(".jp-tab")].map((tab) => {
      const r = tab.getBoundingClientRect();
      const border = parseFloat(getComputedStyle(tab).borderLeftWidth);
      const range = document.createRange();
      const text = [...tab.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
      range.selectNodeContents(text);
      const tr = range.getBoundingClientRect();
      const inner = (b) => b.left >= r.left + border - 0.5 && b.right <= r.right - border + 0.5 && b.top >= r.top + border - 0.5 && b.bottom <= r.bottom - border + 0.5;
      const icons = [...tab.querySelectorAll("img")].map((i) => i.getBoundingClientRect());
      const check = tab.querySelector(".jp-tab-check")?.getBoundingClientRect();
      const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return { label: text.textContent.trim(), h: Math.round(r.height), w: Math.round(r.width), textInside: inner(tr), iconsInside: icons.every(inner), checkClear: !check || !overlap(check, tr) };
    }));
    check(`ML-15 (${tag}): las tres pestañas del lector miden al menos 44 px de alto`, tabs.length === 3 && tabs.every((x) => x.h >= 44), JSON.stringify(tabs));
    check(`ML-16 (${tag}): el nombre y los iconos de cada pestaña quedan dentro de su borde y la marca de «leída» no toca el texto`, tabs.every((x) => x.textInside && x.iconsInside && x.checkClear), JSON.stringify(tabs));
    check(`ML-17 (${tag}): el lector no se sale por los lados`, await noSideOverflow(all.page));
    const back = await box(all.page, ".jp-reader-footer .jp-back");
    const main = await box(all.page, ".jp-reader-footer .jp-action--primary");
    const sideBySide = back && main && back.r <= main.x + 1 && Math.abs(back.y - main.y) <= 1 && back.h >= 44 && back.w >= 44;
    check(`ML-18 (${tag}): «Volver a la bitácora» está en el pie, como flecha de ≥ 44 px a la izquierda de la acción principal`, sideBySide, JSON.stringify({ back, main }));
    await all.page.screenshot({ path: `/tmp/ml-${vp.width}x${vp.height}-reader.png` });
    check(`ML-12 (${tag}): sin errores de consola`, t.errors.length === 0 && all.errors.length === 0, [...t.errors, ...all.errors].join(" | "));
    await all.close();
  }
  // ---- Pantallas bajas, enlaces sin subrayado, foco inicial y vuelta al inicio del texto (pulido de la Bitácora) ----------------------------
  for (const vp of [{ width: 844, height: 390 }, { width: 1280, height: 720 }]) {
    const tag = `${vp.width}×${vp.height}`;
    const t = await open({ viewport: vp, seed: progress(configJson.route.length) });
    await t.start();
    await t.page.locator("button", { hasText: "Bitácora" }).first().click();
    await t.page.waitForTimeout(500);
    const focus = await t.page.evaluate(() => ({ onClose: document.activeElement?.classList.contains("jp-close"), inCard: !!document.activeElement?.closest(".jp-card") }));
    check(`ML-19 (${tag}): con todo completado, el foco inicial del índice va a la primera tarjeta y no a la X de cerrar`, !focus.onClose && focus.inCard, JSON.stringify(focus));
    await t.page.locator(".jp-card").first().getByRole("button").click();
    await t.page.waitForTimeout(500);
    const reader = await t.page.evaluate(() => {
      const d = document.querySelector(".jp-dialog--reader");
      d.scrollTop = d.scrollHeight;
      const a = document.querySelector(".jp-article").getBoundingClientRect();
      const f = document.querySelector(".jp-reader-footer").getBoundingClientRect();
      const lines = [...document.querySelectorAll(".jp-article .block-paragraph")].some((p) => { const r = p.getBoundingClientRect(); return r.height > 0 && r.bottom > d.getBoundingClientRect().top && r.top < f.top; });
      return { articleHeight: Math.round(a.height), footerInside: f.bottom <= innerHeight + 1, textVisible: lines };
    });
    check(`ML-20 (${tag}): el texto del lector tiene sitio (se ve al desplazar la ventana) y el pie sigue a la vista`, reader.articleHeight > 100 && reader.textVisible && reader.footerInside, JSON.stringify(reader));
    const underlines = await t.page.evaluate(() => [".jp-link"].map((sel) => getComputedStyle(document.querySelector(sel)).textDecorationLine));
    check(`ML-21 (${tag}): «Ver insignia» no va subrayado`, underlines.every((x) => x === "none"), JSON.stringify(underlines));
    await t.page.locator(".jp-dialog--reader").evaluate((d) => { d.scrollTop = d.scrollHeight; });
    await t.page.getByRole("tab").nth(1).click();
    await t.page.waitForTimeout(300);
    const top = await t.page.evaluate(() => { const d = document.querySelector(".jp-dialog--reader"); const tabs = document.querySelector(".jp-tabs").getBoundingClientRect(); return { tabsVisible: tabs.top >= d.getBoundingClientRect().top - 1, articleTop: document.querySelector(".jp-article").scrollTop }; });
    check(`ML-22 (${tag}): al cambiar de sección el texto empieza desde arriba con las pestañas a la vista`, top.tabsVisible && top.articleTop === 0, JSON.stringify(top));
    check(`ML-23 (${tag}): sin errores de consola`, t.errors.length === 0, t.errors.join(" | "));
    await t.close();
  }
  {
    const t = await open({ viewport: { width: 1280, height: 720 }, seed: progress(2) });
    await t.start();
    await t.page.getByRole("button", { name: "Insignias" }).click();
    await t.page.waitForTimeout(500);
    const reset = await t.page.evaluate(() => getComputedStyle(document.querySelector(".bpk-reset")).textDecorationLine);
    check("ML-24: «Reiniciar recorrido» de la colección no va subrayado", reset === "none", reset);
    await t.close();
  }
  // Cabeceras fijas: al desplazar hasta el final, la cabecera (con su X de cerrar) sigue exactamente donde estaba.
  /** Desplaza hasta el final el contenedor que se desplaza dentro de `dialog` y dice si `head` y `close` siguen en su sitio. */
  const stays = (page, dialog, head, close) => page.evaluate(([dialog, head, close]) => {
    const d = document.querySelector(dialog);
    const pos = () => [head, close].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().top));
    const before = pos();
    const scrollers = [d, ...d.querySelectorAll("*")].filter((e) => e.scrollHeight > e.clientHeight + 4 && ["auto", "scroll"].includes(getComputedStyle(e).overflowY));
    for (const e of scrollers) e.scrollTop = e.scrollHeight;
    const after = pos();
    return { ok: scrollers.length > 0 && before.every((v, i) => Math.abs(v - after[i]) <= 1), before, after, scrollers: scrollers.length };
  }, [dialog, head, close]);
  /** El pie fijo no salta al llegar al final: mide su borde inferior un poco antes del final y en el final. */
  const steadyFooter = (page, dialog, footer) => page.evaluate(([dialog, footer]) => {
    const d = document.querySelector(dialog);
    const max = d.scrollHeight - d.clientHeight;
    if (max < 60) return { ok: true, max };
    const at = (top) => { d.scrollTop = top; return Math.round(document.querySelector(footer).getBoundingClientRect().bottom * 10) / 10; };
    const near = at(max - 40); const end = at(max);
    return { ok: Math.abs(near - end) <= 0.5, near, end, max };
  }, [dialog, footer]);
  for (const vp of [{ width: 360, height: 640 }, { width: 844, height: 390 }, { width: 1280, height: 720 }]) {
    const tag = `${vp.width}×${vp.height}`;
    const t = await open({ viewport: vp, seed: progress(5) });
    await t.start();
    await t.page.locator("button", { hasText: "Bitácora" }).first().click();
    await t.page.waitForTimeout(400);
    const cy = (b) => b.y + b.h / 2;
    const ix = { close: await box(t.page, ".jp-header .jp-close"), ref: await box(t.page, vp.width > 740 ? ".jp-progress" : ".jp-title-block") };
    check(`ML-30 (${tag}): la X del índice está centrada con su fila (${vp.width > 740 ? "la cápsula de avance" : "el título"})`, Math.abs(cy(ix.close) - cy(ix.ref)) <= 2, JSON.stringify(ix));
    const indexFoot = await steadyFooter(t.page, ".jp-dialog--index", ".jp-footer");
    check(`ML-32 (${tag}): «Volver al mapa» no salta al llegar al final del índice`, indexFoot.ok, JSON.stringify(indexFoot));
    const index = await stays(t.page, ".jp-dialog--index", ".jp-header", ".jp-close");
    check(`ML-25 (${tag}): la cabecera del índice y su X quedan fijas al desplazar`, index.ok, JSON.stringify(index));
    await t.page.locator(".jp-card").nth(2).getByRole("button").click();
    await t.page.waitForTimeout(400);
    const rx = { close: await box(t.page, ".jp-reader-title .jp-close"), title: await box(t.page, ".jp-reader-title h1") };
    check(`ML-31 (${tag}): la X del lector está centrada con el título`, Math.abs(cy(rx.close) - cy(rx.title)) <= 2, JSON.stringify(rx));
    const readerFoot = await steadyFooter(t.page, ".jp-dialog--reader", ".jp-reader-footer");
    check(`ML-33 (${tag}): el botón del pie del lector no salta al llegar al final`, readerFoot.ok, JSON.stringify(readerFoot));
    const reader = await stays(t.page, ".jp-dialog--reader", ".jp-tabs", ".jp-close");
    check(`ML-26 (${tag}): la cabecera del lector (con las pestañas y la X) queda fija al desplazar`, reader.ok, JSON.stringify(reader));
    await t.page.locator(".jp-link").click();
    await t.page.waitForTimeout(400);
    const detail = await stays(t.page, ".bpk-dialog", ".bpk-header", ".bpk-icon-button--close");
    check(`ML-27 (${tag}): la cabecera del detalle de la insignia («Mi colección» y la X) queda fija al desplazar`, detail.ok || detail.scrollers === 0, JSON.stringify(detail));
    await t.page.locator(".bpk-back-label").click();
    await t.page.waitForTimeout(400);
    const collection = await stays(t.page, ".bpk-dialog", ".bpk-header", ".bpk-icon-button--close");
    check(`ML-28 (${tag}): la cabecera de «Mis insignias» queda fija al desplazar`, collection.ok, JSON.stringify(collection));
    check(`ML-29 (${tag}): sin errores de consola`, t.errors.length === 0, t.errors.join(" | "));
    await t.close();
  }
} catch (e) {
  check(`excepción no controlada: ${String(e?.stack ?? e).split("\n").slice(0, 2).join(" ")}`, false);
} finally {
  await finish();
}
