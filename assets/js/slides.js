/* ==========================================================================
   slides.js — الاستوديو: قوالب سلايدات جاهزة + تعديل + عرض
   --------------------------------------------------------------------------
   المعلم بيختار قالب، بيعدّل النصوص، بيحفظ (مسودة أو منشور)، وبيعرض على الفصل.
   الطالب بيفتح العروض المنشورة في وضع العرض بس.
   ========================================================================== */

import { focusLayer, listState, listReady } from "./ui.js";

const TEMPLATES = {
  lesson: {
    label: "درس",
    slides: [
      { layout: "title", title: "عنوان الدرس", body: "اسم المعلم — الفصل" },
      { layout: "bullets", title: "أهداف الدرس", body: "الهدف الأول\nالهدف التاني\nالهدف التالت" },
      { layout: "bullets", title: "الشرح", body: "النقطة الأولى\nالنقطة التانية" }
    ]
  },
  concept: {
    label: "مفهوم + مثال",
    slides: [
      { layout: "title", title: "المفهوم", body: "تعريف سريع" },
      { layout: "two", title: "المفهوم", body: "التعريف هنا\n\nمثال: المثال هنا" }
    ]
  },
  quiz: {
    label: "سؤال سريع",
    slides: [
      { layout: "title", title: "سؤال سريع", body: "جاهزين؟" },
      { layout: "quiz", title: "السؤال هنا؟", body: "الاختيار الأول\nالاختيار التاني\nالاختيار التالت" }
    ]
  }
};

function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function slideHTML(slide, i, total, tpl) {
  const body = String(slide.body || "");
  if (slide.layout === "title") {
    return `
      <div class="slide slide--title">
        <div class="slide__kicker">${esc(tpl)}</div>
        <h2>${esc(slide.title || "")}</h2>
        <p>${esc(body)}</p>
        <div class="slide__num">${i + 1} / ${total}</div>
      </div>`;
  }
  if (slide.layout === "quiz") {
    return `
      <div class="slide">
        <h2>${esc(slide.title || "")}</h2>
        <ol class="slide__options">${body.split("\n").filter(Boolean).map((o) => `<li>${esc(o)}</li>`).join("")}</ol>
        <div class="slide__num">${i + 1} / ${total}</div>
      </div>`;
  }
  if (slide.layout === "two") {
    const [a, b] = body.split("\n\n");
    return `
      <div class="slide">
        <h2>${esc(slide.title || "")}</h2>
        <div class="slide__two"><div>${esc(a || "")}</div><div>${esc(b || "")}</div></div>
        <div class="slide__num">${i + 1} / ${total}</div>
      </div>`;
  }
  return `
    <div class="slide">
      <h2>${esc(slide.title || "")}</h2>
      <ul class="slide__bullets">${body.split("\n").filter(Boolean).map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
      <div class="slide__num">${i + 1} / ${total}</div>
    </div>`;
}

/** وضع العرض: يغطي الشاشة ويتنقل بالأسهم أو الأزرار */
export function presentDeck(deck) {
  const slides = deck.slides || [];
  if (!slides.length) return;
  let idx = 0;
  const tpl = (TEMPLATES[deck.template] || {}).label || "عرض";
  const wrap = document.createElement("div");
  wrap.className = "presenter";
  wrap.innerHTML = `
    <div class="presenter__bar">
      <strong>${esc(deck.title)}</strong>
      <div class="row" style="gap:.4rem">
        <button class="btn btn--ghost btn--sm" type="button" data-pres-prev>السابق</button>
        <button class="btn btn--ghost btn--sm" type="button" data-pres-next>التالي</button>
        <button class="btn btn--danger btn--sm" type="button" data-pres-close>خروج</button>
      </div>
    </div>
    <div class="presenter__stage" data-pres-stage></div>`;
  document.body.appendChild(wrap);

  const stage = wrap.querySelector("[data-pres-stage]");
  const paint = () => { stage.innerHTML = slideHTML(slides[idx], idx, slides.length, tpl); };
  const close = () => { document.removeEventListener("keydown", onKey); wrap.remove(); releaseFocus(); };
  const releaseFocus = focusLayer(wrap, deck.title || "العرض", close);
  const next = () => { if (idx < slides.length - 1) { idx += 1; paint(); } };
  const prev = () => { if (idx > 0) { idx -= 1; paint(); } };
  const onKey = (e) => {
    if (e.defaultPrevented) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown" || (e.key === " " && !e.target.closest("button"))) { e.preventDefault(); next(); }
    if (e.key === "ArrowRight" || e.key === "ArrowUp") { e.preventDefault(); prev(); }
  };

  wrap.querySelector("[data-pres-next]").addEventListener("click", next);
  wrap.querySelector("[data-pres-prev]").addEventListener("click", prev);
  wrap.querySelector("[data-pres-close]").addEventListener("click", close);
  document.addEventListener("keydown", onKey);
  paint();
}

/**
 * الاستوديو: قايمة العروض + المحرر.
 * @param {HTMLElement} host
 * @param {{api:object, classId:string, canEdit:boolean}} opts
 */
export function mountStudio(host, opts) {
  const api = opts.api;
  const classId = opts.classId;
  const canEdit = !!opts.canEdit;

  let decks = [];
  let editing = null; // {id,title,template,slides,isPublished}

  host.innerHTML = `
    <div class="card" style="margin-bottom:1rem">
      <div class="card__head">
        <div><h3>${canEdit ? "عروضي" : "عروض الفصل"}</h3><p class="muted small">${canEdit ? "اختار قالب جاهز، عدّل، واحفظ. لما تنشر العرض الطلاب يشوفوه." : "العروض اللي المعلم نشرها."}</p></div>
        ${canEdit ? '<button class="btn btn--primary btn--sm" type="button" data-deck-new>+ عرض جديد</button>' : ""}
      </div>
      <div data-deck-list style="padding:0 1rem 1rem"></div>
    </div>
    <div data-deck-editor hidden></div>`;

  const listBox = host.querySelector("[data-deck-list]");
  const editorBox = host.querySelector("[data-deck-editor]");

  function renderList() {
    if (!decks.length) {
      listBox.innerHTML = `<div class="empty">${canEdit ? "مفيش عروض لسه — ابدأ عرض جديد من زرار فوق." : "المعلم لسه منشرش عروض."}</div>`;
      return;
    }
    listBox.innerHTML = decks.map((d) => `
      <div class="card" style="margin-bottom:.6rem;box-shadow:none">
        <div class="row row--between" style="gap:.5rem;flex-wrap:wrap;align-items:center">
          <div>
            <strong>${esc(d.title)}</strong>
            <span class="badge ${d.isPublished ? "badge--active" : "badge--pending"}">${d.isPublished ? "منشور" : "مسودة"}</span>
            <div class="small muted">${d.slidesCount} سلايد · ${(TEMPLATES[d.template] || {}).label || d.template}</div>
          </div>
          <div class="row" style="gap:.35rem;flex-wrap:wrap">
            <button class="btn btn--primary btn--sm" type="button" data-deck-present="${esc(d.id)}">اعرض</button>
            ${canEdit ? `<button class="btn btn--ghost btn--sm" type="button" data-deck-edit="${esc(d.id)}">تعديل</button>
            <button class="btn btn--danger btn--sm" type="button" data-deck-del="${esc(d.id)}">حذف</button>` : ""}
          </div>
        </div>
      </div>`).join("");
  }

  function slideEditor(s, i) {
    return `
      <div class="card" style="margin-bottom:.6rem;box-shadow:none" data-slide="${i}">
        <div class="row row--between" style="align-items:center;gap:.4rem">
          <strong class="small">سلايد ${i + 1}</strong>
          <div class="row" style="gap:.3rem">
            <button class="btn btn--ghost btn--sm" type="button" aria-label="حرّك السلايد ${i + 1} لفوق" data-slide-up="${i}">↑</button>
            <button class="btn btn--ghost btn--sm" type="button" aria-label="حرّك السلايد ${i + 1} لتحت" data-slide-down="${i}">↓</button>
            <button class="btn btn--danger btn--sm" type="button" data-slide-del="${i}">حذف</button>
          </div>
        </div>
        <div class="field"><label class="tiny">العنوان</label>
          <input class="input" aria-label="عنوان السلايد ${i + 1}" data-slide-title="${i}" value="${esc(s.title)}"></div>
        <div class="field"><label class="tiny">النص (كل سطر = نقطة أو اختيار)</label>
          <textarea class="textarea" aria-label="نص السلايد ${i + 1}" data-slide-body="${i}" style="min-height:70px">${esc(s.body)}</textarea></div>
      </div>`;
  }

  function renderEditor() {
    if (!editing) { editorBox.hidden = true; editorBox.innerHTML = ""; return; }
    editorBox.hidden = false;
    editorBox.innerHTML = `
      <div class="card">
        <div class="card__head">
          <div><h3>${editing.id ? "تعديل العرض" : "عرض جديد"}</h3><p class="muted small">اكتب عنوان العرض وعدّل السلايدات.</p></div>
          <button class="btn btn--ghost btn--sm" type="button" data-deck-close>إغلاق</button>
        </div>
        <div style="padding:0 1rem 1rem">
          <div class="field"><label>عنوان العرض</label><input class="input" aria-label="عنوان العرض" data-deck-title value="${esc(editing.title)}"></div>
          <div class="row" style="gap:.4rem;flex-wrap:wrap;margin-bottom:.6rem">
            ${Object.entries(TEMPLATES).map(([k, t]) => `<button class="btn btn--sm ${editing.template === k ? "btn--primary" : "btn--ghost"}" type="button" data-deck-tpl="${k}">${t.label}</button>`).join("")}
          </div>
          <div data-slides>${(editing.slides || []).map(slideEditor).join("")}</div>
          <div class="row" style="gap:.4rem;flex-wrap:wrap;margin-top:.6rem">
            <button class="btn btn--ghost btn--sm" type="button" data-slide-add>+ سلايد</button>
            <button class="btn btn--ghost btn--sm" type="button" data-deck-preview>معاينة</button>
            <button class="btn btn--primary btn--sm" type="button" data-deck-save>حفظ</button>
            <button class="btn btn--ok btn--sm" type="button" data-deck-publish>حفظ ونشر للفصل</button>
          </div>
        </div>
      </div>`;
  }

  function collect() {
    const title = editorBox.querySelector("[data-deck-title]").value.trim();
    const slides = Array.from(editorBox.querySelectorAll("[data-slide]")).map((row) => ({
      layout: (editing.slides[Number(row.dataset.slide)] || {}).layout || "bullets",
      title: row.querySelector("[data-slide-title]").value,
      body: row.querySelector("[data-slide-body]").value
    }));
    return { title, slides };
  }

  async function refresh() {
    listState(listBox, { kind: "loading", title: "جاري تحميل العروض…" });
    try {
      const res = await api.classDecks(classId);
      decks = res.decks || [];
    } catch (e) {
      listState(listBox, { kind: "error", iconName: "book", title: "تعذّر تحميل العروض", detail: e.message || "", retry: refresh });
      return;
    }
    listReady(listBox);
    renderList();
  }

  host.addEventListener("click", async (e) => {
    const t = e.target;
    const q = (sel) => t.closest(sel);

    if (q("[data-deck-new]")) {
      const tpl = TEMPLATES.lesson;
      editing = { id: null, title: "عرض جديد", template: "lesson", slides: tpl.slides.map((s) => ({ ...s })), isPublished: false };
      renderEditor();
      return;
    }
    const edit = q("[data-deck-edit]");
    if (edit) {
      const d = decks.find((x) => x.id === edit.dataset.deckEdit);
      if (!d) return;
      editing = { id: d.id, title: d.title, template: d.template, slides: (d.slides || []).map((s) => ({ ...s })), isPublished: d.isPublished };
      renderEditor();
      return;
    }
    const present = q("[data-deck-present]");
    if (present) {
      const d = decks.find((x) => x.id === present.dataset.deckPresent);
      if (d) presentDeck(d);
      return;
    }
    const del = q("[data-deck-del]");
    if (del) {
      if (!confirm("حذف العرض؟")) return;
      try {
        await api.deleteSlideDeck(del.dataset.deckDel);
        await refresh();
      } catch (err) { alert(err.message || "تعذّر الحذف"); }
      return;
    }
    const tplBtn = q("[data-deck-tpl]");
    if (tplBtn && editing) {
      const key = tplBtn.dataset.deckTpl;
      if (!confirm("تبديل القالب هيستبدل السلايدات الحالية. تكمل؟")) return;
      editing.template = key;
      editing.slides = TEMPLATES[key].slides.map((s) => ({ ...s }));
      renderEditor();
      return;
    }
    const addSlide = q("[data-slide-add]");
    if (addSlide && editing) {
      const { title, slides } = collect();
      editing.title = title;
      editing.slides = [...slides, { layout: "bullets", title: "سلايد جديد", body: "" }];
      renderEditor();
      return;
    }
    const up = q("[data-slide-up]");
    const down = q("[data-slide-down]");
    if ((up || down) && editing) {
      const { title, slides } = collect();
      const i = Number((up || down).dataset.slideUp || (up || down).dataset.slideDown);
      const j = up ? i - 1 : i + 1;
      if (j >= 0 && j < slides.length) {
        [slides[i], slides[j]] = [slides[j], slides[i]];
      }
      editing.title = title;
      editing.slides = slides;
      renderEditor();
      return;
    }
    const delSlide = q("[data-slide-del]");
    if (delSlide && editing) {
      const { title, slides } = collect();
      slides.splice(Number(delSlide.dataset.slideDel), 1);
      editing.title = title;
      editing.slides = slides;
      renderEditor();
      return;
    }
    const preview = q("[data-deck-preview]");
    if (preview && editing) {
      const { title, slides } = collect();
      presentDeck({ title: title || "معاينة", template: editing.template, slides });
      return;
    }
    const save = q("[data-deck-save]");
    const publish = q("[data-deck-publish]");
    if ((save || publish) && editing) {
      const btn = save || publish;
      const { title, slides } = collect();
      if (!title) { alert("اكتب عنوان العرض"); return; }
      btn.disabled = true;
      try {
        const res = await api.saveSlideDeck({
          classId,
          id: editing.id,
          title,
          template: editing.template,
          slides,
          publish: !!publish
        });
        editing.id = (res && res.id) || editing.id;
        editing.isPublished = !!publish || editing.isPublished;
        await refresh();
        editing = null;
        renderEditor();
      } catch (err) {
        alert(err.message || "تعذّر الحفظ");
      }
      btn.disabled = false;
      return;
    }
    if (q("[data-deck-close]")) {
      editing = null;
      renderEditor();
    }
  });

  renderEditor();
  refresh();
  return { refresh };
}
