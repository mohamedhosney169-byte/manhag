/* متجر الكورسات: تصفح، تفاصيل، شراء (مجاني فوري أو تحويل يدوي) */
import { api } from "../backend.js";
import { requireSession } from "../guard.js";
import * as ui from "../ui.js";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ allowPending: false });

if (session) {
  const me = session.profile;
  const isStudent = me.role === "student";

  ui.renderShell({
    active: "store",
    profile: me,
    title: "المتجر",
    subtitle: "كورسات المعلمين — اشتري وافتح الدروس"
  });
  ui.hydrateIcons();

  let courses = [];
  let current = null;

  const money = (n) => `${Number(n || 0).toLocaleString("en-US")} جنيه`;

  async function load() {
    const box = ui.qs("#storeGrid");
    ui.listState(box, { kind: "loading", title: "جاري تحميل المتجر…" });
    try {
      courses = await api.storeCourses();
    } catch (err) {
      ui.listState(box, { kind: "error", iconName: "book", title: "تعذّر تحميل المتجر", detail: err.message || "", retry: load });
      return;
    }
    ui.listReady(box);

    if (!courses.length) {
      box.innerHTML = `<div class="card"><div class="empty">${ui.icon("book")}<strong>مفيش كورسات منشورة لسه</strong>لما معلم ينشر كورس هيظهر هنا.</div></div>`;
      return;
    }

    box.innerHTML = `<div class="grid grid--3">${courses.map((c) => `
      <button type="button" class="card linkcard store-course" data-course="${ui.esc(c.id)}">
        <span class="linkcard__icon">${ui.icon("book")}</span>
        <strong>${ui.esc(c.title)}</strong>
        <span class="small muted">${ui.esc(c.teacherName)}${c.specialization ? ` · ${ui.esc(c.specialization)}` : ""}</span>
        <span class="small muted">${Number(c.lessonsCount || 0)} درس · ${Number(c.students || 0)} طالب</span>
        <span class="row row--between">
          <span class="badge ${Number(c.price) > 0 ? "badge--pending" : "badge--active"}">${ui.priceLabel(c.price)}</span>
          ${c.enrolled ? '<span class="badge badge--active">مفتوح لك</span>' : ""}
        </span>
      </button>`).join("")}</div>`;
    ui.hydrateIcons();
  }

  async function openCourse(id) {
    let c;
    try {
      c = await api.courseDetails(id);
    } catch (err) {
      ui.toast(err.message || "تعذّر فتح الكورس", "err");
      return;
    }
    current = c;
    ui.qs("#courseTitle").textContent = c.title;
    ui.qs("#courseMeta").textContent = `${c.teacherName} · ${ui.priceLabel(c.price)} · ${(c.lessons || []).length} درس`;

    const lessons = c.lessons || [];
    const prog = c.progress || { done: 0, total: lessons.length };
    ui.qs("#courseBody").innerHTML = `
      ${c.description ? `<p class="small" style="white-space:pre-wrap">${ui.esc(c.description)}</p>` : ""}
      ${prog.total ? `<div class="tiny muted">تقدمك: ${Number(prog.done || 0)} من ${Number(prog.total)} درس</div>` : ""}
      <div>
        <strong class="small">الدروس</strong>
        ${lessons.length ? lessons.map((l) => `
          <div style="border-bottom:1px solid var(--line);padding:.55rem 0">
            <div class="row row--between" style="gap:.5rem">
              <strong class="small">${ui.esc(l.title)}${l.isPreview ? ' <span class="badge badge--active">معاينة</span>' : ""}</strong>
              ${l.completed ? '<span class="badge badge--active">تم</span>' : ""}
            </div>
            ${l.videoPath
              ? `<video class="lesson-video" controls preload="metadata" data-video="${ui.esc(l.videoPath)}" style="width:100%;max-height:240px;border-radius:10px;margin-top:.4rem;background:#000"></video>`
              : ""}
            ${l.content
              ? `<div class="small muted" style="white-space:pre-wrap;margin-top:.25rem">${ui.esc(l.content)}</div>`
              : (l.videoPath ? "" : `<div class="tiny muted">🔒 المحتوى بيفتح بعد الشراء</div>`)}
            ${c.enrolled && !l.completed
              ? `<button class="btn btn--ghost btn--sm" type="button" data-done-lesson="${ui.esc(l.id)}" style="margin-top:.4rem">علّم كـ مكتمل</button>`
              : ""}
          </div>`).join("") : '<p class="small muted">المعلم لسه مضافش دروس.</p>'}
      </div>`;

    // لينكات الفيديو الموقّعة (المشتري/المعلم/المدير، والمعاينة للكل)
    ui.qsa("#courseBody video[data-video]").forEach(async (v) => {
      try {
        const url = await api.lessonVideoUrl(v.dataset.video);
        if (url) v.src = url;
      } catch (err) {
        v.replaceWith(Object.assign(document.createElement("div"), {
          className: "tiny muted", textContent: "الفيديو مش متاح لك"
        }));
      }
    });

    const buy = ui.qs("#buyBox");
    if (c.enrolled) {
      buy.innerHTML = `<div class="notice notice--ok"><span data-icon="check"></span><div>الكورس مفتوح لك — كل الدروس متاحة.</div></div>`;
    } else if (!isStudent) {
      buy.innerHTML = `<div class="notice notice--info"><span data-icon="info"></span><div>الشراء متاح للطلاب بس.</div></div>`;
    } else if (c.myPurchase && c.myPurchase.status === "submitted") {
      buy.innerHTML = `<div class="notice notice--warn"><span data-icon="clock"></span><div>دفعتك مستنية تأكيد الإدارة (${money(c.myPurchase.amount)}).</div></div>`;
    } else if (c.myPurchase && c.myPurchase.status === "rejected") {
      buy.innerHTML = `<div class="notice notice--danger"><span data-icon="info"></span><div>الدفعة اللي فاتت اترفضت${c.myPurchase.note ? ` (${ui.esc(c.myPurchase.note)})` : ""} — تقدر تبعت تاني.</div></div>
        <button class="btn btn--primary btn--block" type="button" id="buyStart" style="margin-top:.6rem">${Number(c.price) > 0 ? `اشتري بمبلغ ${money(c.price)}` : "افتح الكورس"}</button>`;
    } else {
      buy.innerHTML = `<button class="btn btn--primary btn--block" type="button" id="buyStart">${Number(c.price) > 0 ? `اشتري بمبلغ ${money(c.price)}` : "افتح الكورس (مجاني)"}</button>`;
    }
    ui.hydrateIcons();
    ui.qs("#courseModal").hidden = false;
  }

  ui.qsa("[data-close]").forEach((b) => b.addEventListener("click", () => {
    const el = ui.qs(`#${b.dataset.close}`);
    if (el) el.hidden = true;
  }));

  ui.qs("#storeGrid").addEventListener("click", (e) => {
    const card = e.target.closest("[data-course]");
    if (card) openCourse(card.dataset.course);
  });

  document.addEventListener("click", async (e) => {
    const done = e.target.closest("[data-done-lesson]");
    if (done) {
      ui.setBusy(done, true, "…");
      try {
        await api.markLessonProgress(done.dataset.doneLesson, null, true);
        await openCourse(current.id);
        ui.toast("اتسجل إنك خلصت الدرس", "ok", 2500);
      } catch (err) {
        ui.toast(err.message || "تعذّر تسجيل التقدم", "err");
        ui.setBusy(done, false);
      }
      return;
    }
  });

  document.addEventListener("click", async (e) => {
    if (e.target.id !== "buyStart") return;
    if (!current) return;
    if (Number(current.price) <= 0) {
      try {
        await api.buyCourse(current.id, {});
        ui.qs("#courseModal").hidden = true;
        await load();
        await openCourse(current.id);
        ui.toast("الكورس اتفتح لك", "ok", 3000);
      } catch (err) {
        ui.toast(err.message || "تعذّر فتح الكورس", "err");
      }
      return;
    }
    ui.qs("#buyMeta").textContent = `${current.title} — ${money(current.price)}`;
    ui.qs("#buyReference").value = "";
    ui.qs("#buyNote").value = "";
    ui.qs("#buyProof").value = "";
    ui.showError(ui.qs("#buyError"), "");
    ui.qs("#buyModal").hidden = false;
  });

  ui.qs("#buySubmit").addEventListener("click", async () => {
    const btn = ui.qs("#buySubmit");
    const file = ui.qs("#buyProof").files?.[0] || null;
    if (!file) return ui.showError(ui.qs("#buyError"), "ارفع صورة التحويل");
    ui.setBusy(btn, true, "بيتبعت…");
    try {
      await api.buyCourse(current.id, {
        reference: ui.qs("#buyReference").value.trim(),
        note: ui.qs("#buyNote").value.trim(),
        proofFile: file
      });
      ui.qs("#buyModal").hidden = true;
      ui.qs("#courseModal").hidden = true;
      await load();
      ui.toast("الطلب اتبعت — استنى تأكيد الإدارة", "ok", 5000);
    } catch (err) {
      ui.showError(ui.qs("#buyError"), err.message || "تعذّر إرسال الإثبات");
    } finally {
      ui.setBusy(btn, false);
    }
  });

  await load();
}
