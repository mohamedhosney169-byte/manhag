/* قسم «المعلمين والفصول» المشترك — نفس الشكل والمنطق في الرئيسية ولوحة الطالب */
import { api } from "./backend.js";
import * as ui from "./ui.js";

/** حالة انضمام الطالب لفصل معيّن */
export function classJoinState(c) {
  if (c.joined) return { key: "active", label: "مشترك بالفعل" };
  if (c.requestStatus === "pending") return { key: "pending", label: "الطلب بانتظار الموافقة" };
  if (c.requestStatus === "rejected") return { key: "rejected", label: "الطلب اترفض — اطلب تاني" };
  return null;
}

/** نص الأسعار اللي بيظهر تحت اسم المعلم */
export function priceText(t) {
  const parts = [];
  parts.push(`المحتوى ${ui.priceLabel(t.contentPrice, t.contentDays)}`);
  parts.push(Number(t.sessionPrice || 0) > 0 ? `الحصة ${ui.priceLabel(t.sessionPrice)}` : "الحصة مجانية");
  return parts.join(" · ");
}

/** قايمة المعلمين من نفس دالة القاعدة اللي لوحة الطالب بتستخدمها */
export function loadTeacherDirectory() {
  return api.teacherDirectory();
}

/** إرسال طلب انضمام لفصل */
export function requestJoin(classId) {
  return api.requestClassJoin(classId, "");
}

/**
 * كروت المعلمين والفصول.
 * @param {Array} teachers
 * @param {{canJoin?:boolean}} opts
 */
export function teacherCardsHTML(teachers, opts = {}) {
  const canJoin = opts.canJoin !== false;
  if (!teachers.length) {
    return `<div class="card"><div class="empty">${ui.icon("users")}<strong>مفيش معلمين متاحين دلوقتي</strong>لما معلم يفتح فصله هتلاقيه هنا.</div></div>`;
  }
  return teachers.map((t) => `
    <div class="card" style="margin-bottom:.8rem">
      <div class="card__head">
        <div>
          <h3 style="margin-bottom:.15rem">${ui.esc(t.teacherName)}</h3>
          <p class="muted small" style="margin:0">${ui.esc(t.specialization || "معلم")} · ${t.classesCount} فصل · ${t.studentsCount} طالب</p>
          ${t.headline ? `<p class="small" style="margin:.3rem 0 0">${ui.esc(t.headline)}</p>` : ""}
          <p class="tiny muted" style="margin:.25rem 0 0">${ui.esc(priceText(t))}</p>
        </div>
        <div class="row" style="gap:.4rem;flex-wrap:wrap;justify-content:flex-end">
          ${t.subStatus === "active" ? '<span class="badge badge--active">اشتراكك ساري</span>' : ""}
          <button class="btn btn--primary btn--sm" type="button" data-open-teacher="${t.teacherId}">الملف والأسعار</button>
        </div>
      </div>
      ${t.classes.length ? `<div style="margin-top:.6rem">
        ${t.classes.map((c, i) => {
          const st = classJoinState(c);
          return `
          <div class="row row--between" style="flex-wrap:nowrap;gap:.7rem;padding:.6rem 0;${i < t.classes.length - 1 ? "border-bottom:1px solid var(--line);" : ""}">
            <div style="min-width:0;display:flex;align-items:baseline;gap:.45rem;flex-wrap:wrap">
              <strong class="small">${ui.esc(c.name)}</strong>
              <span class="tiny muted">${ui.esc(c.gradeLevel || "فصل")} · ${c.studentsCount} طالب</span>
            </div>
            <div style="flex:0 0 auto;display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;justify-content:flex-end">
              ${st ? `<span class="badge badge--${st.key}">${st.label}</span>` : ""}
              <a class="btn btn--ghost btn--sm" href="teacher-profile.html?id=${encodeURIComponent(t.teacherId)}">شوف ملف المعلم</a>
              ${c.joined || c.requestStatus === "pending" || !canJoin
                ? ""
                : `<button class="btn btn--primary btn--sm" type="button" data-join-class="${c.id}">اطلب الانضمام</button>`}
            </div>
          </div>`;
        }).join("")}
      </div>` : '<p class="small muted" style="margin:.5rem 0 0">مفيش فصول متاحة عند المعلم ده دلوقتي.</p>'}
    </div>`).join("");
}
