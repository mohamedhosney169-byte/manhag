/* ملف الطالب: بيتفتح للمعلم اللي له علاقة بالطالب، المدير، ولي الأمر، والطالب نفسه */
import { api } from "../backend.js";
import { requireSession } from "../guard.js";
import * as ui from "../ui.js";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ roles: ["student", "teacher", "manager", "parent"], allowPending: false });

if (session) {
  const me = session.profile;
  const studentId = new URLSearchParams(location.search).get("student");

  ui.renderShell({ active: me.role === "manager" ? "manager" : "teacher", profile: me, title: "ملف الطالب", subtitle: "بيانات الطالب والفصول والاشتراك" });
  ui.hydrateIcons();

  const body = () => ui.qs("#profileBody");
  const money = (n) => `${Number(n || 0).toLocaleString("ar-EG")} جنيه`;
  const kindText = (k) => (k === "session" ? "حصة" : "محتوى");

  function shellError(title, message) {
    body().innerHTML = `<div class="card"><div class="empty">${ui.icon("users")}<strong>${ui.esc(title)}</strong>${ui.esc(message || "")}</div></div>`;
  }

  let prof = null;

  async function load() {
    if (!studentId) {
      shellError("مفيش طالب محدد", "افتح الصفحة من اسم الطالب في القوايم.");
      return;
    }
    try {
      prof = await api.studentProfile(studentId);
    } catch (err) {
      shellError("مش قادر تفتح الملف ده", err.message || "");
      return;
    }
    if (!prof) {
      shellError("الطالب مش موجود", "يمكن الحساب اتشال أو مش طالب.");
      return;
    }
    render();
  }

  function row(label, value) {
    return `<div class="row row--between" style="border-bottom:1px solid var(--line);padding:.5rem 0;gap:.6rem">
      <span class="small muted">${label}</span>
      <span class="small" style="text-align:end">${value}</span>
    </div>`;
  }

  function render() {
    const p = prof;
    const classes = p.classes || [];
    const sub = p.subscription;
    const pay = p.payments;

    const relationText = {
      manager: "إدارة المنصة",
      teacher: "معلم للطالب",
      parent: "ولي أمر",
      self: "ملفك"
    }[p.relation] || "";

    body().innerHTML = `
      <div class="page__head">
        <div>
          <h1>${ui.esc(p.fullName)}</h1>
          <p class="muted">@${ui.esc(p.username)}${p.gradeLevel ? ` · ${ui.esc(p.gradeLevel)}` : ""}</p>
        </div>
        <span class="badge badge--active">${ui.esc(relationText)}</span>
      </div>

      <div class="grid grid--2">
        <div class="card">
          <div class="card__head"><div><h3>البيانات الأساسية</h3></div></div>
          <div class="cell-user" style="margin-bottom:.7rem">
            ${ui.avatarHTML({ profile: { fullName: p.fullName, photoURL: p.photo } })}
            <div>
              <strong>${ui.esc(p.fullName)}</strong>
              <span dir="ltr">@${ui.esc(p.username)}</span>
            </div>
          </div>
          ${row("الاسم الكامل", ui.esc(p.fullName))}
          ${row("اسم المستخدم", `<span dir="ltr">@${ui.esc(p.username)}</span>`)}
          ${row("الصف / المرحلة", p.gradeLevel ? ui.esc(p.gradeLevel) : "—")}
          ${p.phone ? row("رقم التواصل", `<span dir="ltr">${ui.esc(p.phone)}</span>`) : row("رقم التواصل", "—")}
          ${p.email ? row("البريد الإلكتروني", `<span dir="ltr">${ui.esc(p.email)}</span>`) : ""}
          ${row("تاريخ الانضمام", ui.fmtDate(p.joinedAt))}
          ${row("حالة الحساب", p.status === "active" ? "مفعّل" : p.status === "pending" ? "بانتظار الموافقة" : "موقوف")}
        </div>

        <div class="stack">
          <div class="card">
            <div class="card__head"><div><h3>النبذة</h3></div></div>
            <p class="small" style="white-space:pre-wrap;margin:0">${p.bio ? ui.esc(p.bio) : "الطالب مفيش عنده نبذة لسه."}</p>
          </div>

          ${sub ? `<div class="card">
            <div class="card__head"><div><h3>الاشتراك معاك</h3></div></div>
            ${row("النوع", kindText(sub.kind))}
            ${row("الحالة", sub.canChat ? '<span class="badge badge--active">ساري</span>' : '<span class="badge badge--suspended">منتهي</span>')}
            ${row("السعر", money(sub.price))}
            ${row("من", ui.fmtDate(sub.startsOn))}
            ${row("لحد", sub.endsOn ? ui.fmtDate(sub.endsOn) : "مفتوح")}
            ${row("عدد التجديدات", String(Number(sub.renewals || 0)))}
          </div>` : ""}

          ${pay ? `<div class="card">
            <div class="card__head"><div><h3>الدفعات${p.relation === "teacher" ? " معاك" : ""}</h3></div></div>
            ${row("عدد الدفعات", String(Number(pay.count || 0)))}
            ${row("إجمالي المؤكد", money(pay.confirmed))}
            ${row("مستني التأكيد", money(pay.pending))}
            ${pay.lastAt ? row("آخر دفعة", ui.fmtDateTime(pay.lastAt)) : ""}
          </div>` : ""}
        </div>
      </div>

      <div class="card" style="margin-top:1rem">
        <div class="card__head">
          <div><h3>الفصول</h3>
          <p class="muted small">${p.relation === "teacher" ? "الفصول المشتركة بينك وبين الطالب" : "الفصول اللي الطالب مشترك فيها"}</p></div>
          <span class="badge">${classes.length}</span>
        </div>
        ${classes.length ? `<div class="table-wrap"><table class="table">
          <thead><tr><th>الفصل</th><th>الصف</th><th>المعلم</th><th>تاريخ الانضمام</th></tr></thead>
          <tbody>
            ${classes.map((c) => `<tr>
              <td data-label="الفصل"><strong class="small">${ui.esc(c.name)}</strong></td>
              <td data-label="الصف"><span class="small muted">${ui.esc(c.gradeLevel || "—")}</span></td>
              <td data-label="المعلم"><span class="small">${ui.esc(c.teacherName || "—")}</span></td>
              <td data-label="تاريخ الانضمام"><span class="small muted">${c.joinedAt ? ui.fmtDate(c.joinedAt) : "—"}</span></td>
            </tr>`).join("")}
          </tbody>
        </table></div>` : `<div class="empty">${ui.icon("users")}<strong>مفيش فصول</strong>الطالب مش مشترك في أي فصل معاك.</div>`}
      </div>`;
  }

  await load();
}
