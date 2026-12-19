/* ملف المعلم العام: نبذة، أسعار الاشتراك، معاينات، طلب اشتراك، الدفع، والشات */
import { api } from "../backend.js";
import { ROLES } from "../config.js";
import { requireSession } from "../guard.js";
import * as ui from "../ui.js";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ roles: ["student", "teacher", "manager", "parent"], allowPending: false });

if (session) {
  const me = session.profile;
  const teacherId = new URLSearchParams(location.search).get("id");

  ui.renderShell({ active: "student", profile: me, title: "ملف المعلم", subtitle: "النبذة والأسعار والمعاينات" });
  ui.hydrateIcons();

  let prof = null;
  let chatTimer = null;
  const isStudent = me.role === "student";

  const money = (n) => `${Number(n || 0).toLocaleString("en-US")} جنيه`;
  const kindLabel = (k) => (k === "session" ? "الحصة" : "المحتوى");
  const statusBadge = (st) => {
    if (st === "active") return '<span class="badge badge--active">اشتراك ساري</span>';
    if (st === "pending") return '<span class="badge badge--pending">بانتظار موافقة المعلم</span>';
    if (st === "approved") return '<span class="badge badge--pending">تمت الموافقة — مستني الدفع</span>';
    if (st === "rejected") return '<span class="badge badge--rejected">الطلب اترفض</span>';
    if (st === "expired") return '<span class="badge badge--suspended">منتهي</span>';
    return "";
  };

  const body = () => ui.qs("#profileBody");

  function shellError(title, message) {
    body().innerHTML = `<div class="card"><div class="empty">${ui.icon("users")}<strong>${ui.esc(title)}</strong>${ui.esc(message)}</div></div>`;
  }

  async function load() {
    if (!teacherId) {
      shellError("مفيش معلم محدد", "افتح الصفحة من قايمة المعلمين.");
      return;
    }
    try {
      prof = await api.teacherProfile(teacherId);
    } catch (err) {
      shellError("تعذّر تحميل ملف المعلم", err.message || "");
      return;
    }
    if (!prof) {
      shellError("المعلم مش موجود", "يمكن الحساب اتشال أو مش معلم.");
      return;
    }
    render();
    if (prof.canChat) {
      await loadChat();
      if (!chatTimer) chatTimer = setInterval(() => { if (!document.hidden) loadChat(); }, 15000);
    }
  }

  /* ------------------------------ الرسم ------------------------------ */
  function render() {
    const sub = prof.mySubscription;
    const req = prof.myRequest;
    const canChat = !!prof.canChat;

    let actionHtml = "";
    if (!isStudent) {
      actionHtml = `<p class="small muted" style="margin:.4rem 0 0">الاشتراك بيتاح للطلاب بس.</p>`;
    } else if (canChat) {
      actionHtml = `<div class="notice notice--ok"><span data-icon="check"></span><div>
        اشتراكك ساري${sub && sub.endsOn ? ` لحد ${ui.fmtDate(sub.endsOn)}` : ""} — تقدر تتكلم مع المعلم من صندوق الرسائل تحت.
      </div></div>`;
    } else if (req && req.status === "pending") {
      actionHtml = `<div class="notice notice--info"><span data-icon="clock"></span><div>
        طلب اشتراك ${kindLabel(req.kind)} وصل للمعلم وبانتظار الموافقة.
      </div></div>`;
    } else if (req && req.status === "approved") {
      actionHtml = `<div class="notice notice--warn"><span data-icon="info"></span><div>
        المعلم وافق على اشتراك ${kindLabel(req.kind)} — حوّل ${money(req.price)} على محفظة المنصة${prof.wallet ? ` <strong dir="ltr">${ui.esc(prof.wallet)}</strong>` : ""} وابعت صورة التحويل. الاشتراك بيتفعّل بعد ما الإدارة تتأكد من التحويل.
      </div>
      <button class="btn btn--primary btn--sm" type="button" data-pay="${req.kind}" style="margin-top:.5rem">ارفع إثبات التحويل</button></div>`;
    } else if (sub && sub.status === "expired") {
      actionHtml = `<div class="notice notice--danger"><span data-icon="lock"></span><div>اشتراكك انتهى — جدد عشان الشات يرجع يفتح.</div></div>`;
    }

    const subButtons = (isStudent && !canChat && !(req && req.status === "approved")) ? `
      <div class="row" style="gap:.5rem;margin-top:.7rem;flex-wrap:wrap">
        <button class="btn btn--primary btn--sm" type="button" data-subscribe="content">اطلب اشتراك المحتوى — ${ui.priceLabel(prof.contentPrice, prof.contentDays)}</button>
        <button class="btn btn--ghost btn--sm" type="button" data-subscribe="session">اطلب حصة — ${ui.priceLabel(prof.sessionPrice)}</button>
        <button class="btn btn--ghost btn--sm" type="button" id="viewProfileBtn">شوف ملف المعلم</button>
      </div>` : "";

    const previews = (prof.previews || []).length ? `
      <div class="stack">
        ${prof.previews.map((p) => `
          <div class="card" style="box-shadow:none;border:1px solid var(--line)">
            <div class="row row--between"><strong class="small">${ui.esc(p.title)}</strong>
              <span class="tiny muted">${ui.esc(p.className)}</span></div>
            ${p.content ? `<p class="small" style="margin:.5rem 0 0;white-space:pre-wrap">${ui.esc(p.content.slice(0, 600))}</p>` : ""}
          </div>`).join("")}
      </div>` : `<p class="small muted">المعلم لسه محدّدش دروس للمعاينة.</p>`;

    const files = (prof.files || []).length ? `
      <div class="stack">
        ${prof.files.map((f) => `
          <div class="row row--between" style="flex-wrap:nowrap;gap:.6rem;border-bottom:1px solid var(--line);padding:.45rem 0">
            <span class="small" style="min-width:0">${ui.esc(f.title)}</span>
            <span class="tiny muted" style="flex:0 0 auto">${ui.esc(f.className)}${f.fileName ? " · " + ui.esc(f.fileName) : ""}</span>
          </div>`).join("")}
        <p class="tiny muted" style="margin:.4rem 0 0">الملفات بتتفتح للطلاب المشتركين في الفصل أو صاحب الاشتراك.</p>
      </div>` : `<p class="small muted">مفيش ملفات معاينة.</p>`;

    const classes = (prof.classes || []).length ? `
      <div class="stack">
        ${prof.classes.map((c) => {
          const st = c.joined ? { key: "active", label: "مشترك بالفعل" }
            : c.requestStatus === "pending" ? { key: "pending", label: "طلب الانضمام معلّق" }
            : c.requestStatus === "rejected" ? { key: "rejected", label: "الانضمام اترفض" } : null;
          return `<div class="row row--between" style="flex-wrap:nowrap;gap:.7rem;padding:.55rem 0;border-bottom:1px solid var(--line)">
            <div style="min-width:0">
              <strong class="small">${ui.esc(c.name)}</strong>
              <div class="tiny muted">${ui.esc(c.gradeLevel || "فصل")} · ${c.studentsCount} طالب</div>
            </div>
            <div style="flex:0 0 auto">
              ${st ? `<span class="badge badge--${st.key}">${st.label}</span>` : (isStudent
                ? `<button class="btn btn--ghost btn--sm" type="button" data-join-class="${c.id}">اطلب الانضمام</button>` : "")}
            </div>
          </div>`;
        }).join("")}
      </div>` : `<p class="small muted">مفيش فصول متاحة دلوقتي.</p>`;

    body().innerHTML = `
      <div class="card" style="margin-bottom:1rem">
        <div class="row row--between" style="align-items:flex-start">
          <div class="row" style="gap:.8rem;align-items:center">
            ${ui.avatarHTML({ profile: { fullName: prof.name, photoURL: prof.photo } }, "lg")}
            <div>
              <h1 style="margin:0;font-size:1.3rem">${ui.esc(prof.name)}</h1>
              <p class="muted small" style="margin:.15rem 0 0">@${ui.esc(prof.username)} · ${ui.esc(prof.specialization || "معلم")}</p>
              ${prof.headline ? `<p class="small" style="margin:.3rem 0 0">${ui.esc(prof.headline)}</p>` : ""}
            </div>
          </div>
          <div class="row" style="gap:.4rem;flex-wrap:wrap;justify-content:flex-end">
            <span class="badge badge--teacher">معلم</span>
            ${prof.experience ? `<span class="badge">خبرة ${prof.experience} سنة</span>` : ""}
            <span class="badge">${prof.studentsCount} طالب</span>
          </div>
        </div>
      </div>

      <div class="grid grid--2" id="teacherDetails">
        <div class="card">
          <div class="card__head"><div><h3>الاشتراك والأسعار</h3>
            <p class="muted small">اشتراك المحتوى بيفتح دروس الفصول وملفاتها، واشتراك الحصة بيحجز حصة مع المعلم.</p></div></div>
          <div class="row" style="gap:.5rem;flex-wrap:wrap;margin-bottom:.6rem">
            <span class="badge badge--active">المحتوى: ${ui.priceLabel(prof.contentPrice, prof.contentDays)}</span>
            <span class="badge badge--pending">الحصة: ${ui.priceLabel(prof.sessionPrice)}</span>
            ${sub ? statusBadge(sub.status) : ""}
          </div>
          ${actionHtml}
          ${subButtons}
          ${(prof.contentPrice > 0 || prof.sessionPrice > 0) && prof.paymentNote
            ? `<div class="notice notice--info" style="margin-top:.7rem"><span data-icon="info"></span><div class="small">${ui.esc(prof.paymentNote)}</div></div>`
            : ""}
        </div>

        <div class="card">
          <div class="card__head"><div><h3>عن المعلم</h3></div></div>
          <p class="small" style="white-space:pre-wrap;margin:0">${ui.esc(prof.about || "المعلم ماضافش نبذة لسه.")}</p>
          ${prof.subjects ? `<div class="row" style="gap:.35rem;flex-wrap:wrap;margin-top:.6rem">
            ${String(prof.subjects).split(/[,،]/).map((s) => s.trim()).filter(Boolean)
              .map((s) => `<span class="badge">${ui.esc(s)}</span>`).join("")}
          </div>` : ""}
        </div>
      </div>

      <div class="card" style="margin-top:1rem">
        <div class="card__head"><div><h3>فصول المعلم</h3><p class="muted small">الانضمام للفصل مجاني — الاشتراك بيفتح المحتوى كله.</p></div></div>
        ${classes}
      </div>

      <div class="grid grid--2" style="margin-top:1rem">
        <div class="card">
          <div class="card__head"><div><h3>دروس للمعاينة</h3><p class="muted small">دروس اختارها المعلم تظهر للكل</p></div></div>
          ${previews}
        </div>
        <div class="card">
          <div class="card__head"><div><h3>ملفات للمعاينة</h3></div></div>
          ${files}
        </div>
      </div>

      <div class="card" style="margin-top:1rem">
        <div class="card__head"><div><h3>رسائل مع المعلم</h3>
          <p class="muted small">الشات بيفتح بعد موافقة المعلم${prof.contentPrice > 0 || prof.sessionPrice > 0 ? " واشتراك ساري" : ""}.</p></div></div>
        ${canChat
          ? `<div id="thread" class="stack" style="max-height:320px;overflow-y:auto;margin-bottom:.7rem"></div>
             <form id="threadForm" class="row" style="gap:.5rem">
               <input class="input grow" id="threadInput" placeholder="اكتب رسالتك…" required>
               <button class="btn btn--primary" type="submit">إرسال</button>
             </form>`
          : `<div class="notice notice--warn"><span data-icon="lock"></span><div>
               الشات مقفول دلوقتي. ${req && req.status === "rejected" ? "طلبك اترفض — تقدر تبعت طلب تاني." : "ابعت طلب اشتراك واستنى موافقة المعلم."}
             </div></div>`}
      </div>`;
  }

  /* ------------------------------ الشات ------------------------------ */
  async function loadChat() {
    const box = ui.qs("#thread");
    if (!box) return;
    let msgs = [];
    try { msgs = await api.chatThread(teacherId); } catch (err) { console.warn(err); return; }
    const myId = session.user.uid;
    box.innerHTML = msgs.length
      ? msgs.map((m) => {
          const mine = m.senderId === myId;
          return `<div style="align-self:${mine ? "flex-start" : "flex-end"};max-width:80%;
            background:${mine ? "var(--brand-soft)" : "var(--line)"};border-radius:12px;padding:.45rem .7rem">
            <div class="small">${ui.esc(m.body)}</div>
            <div class="tiny muted">${ui.fmtDateTime(m.createdAt)}</div>
          </div>`;
        }).join("")
      : `<p class="small muted">مفيش رسائل لسه — ابدأ الكلام.</p>`;
    box.scrollTop = box.scrollHeight;
  }

  /* ------------------------------ الأحداث ------------------------------ */
  ui.qsa("[data-close]").forEach((b) => b.addEventListener("click", () => { ui.qs(`#${b.dataset.close}`).hidden = true; }));
  ui.qsa(".modal").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m) m.hidden = true; }));

  let payKind = null;

  document.addEventListener("click", async (e) => {
    const viewBtn = e.target.closest("#viewProfileBtn");
    if (viewBtn) {
      const target = ui.qs("#teacherDetails");
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    const subBtn = e.target.closest("[data-subscribe]");
    if (subBtn) {
      ui.setBusy(subBtn, true, "بيتبعت…");
      try {
        await api.requestSubscription(teacherId, subBtn.dataset.subscribe, "");
        await load();
        ui.toast("الطلب اتبعت للمعلم", "ok", 5000);
      } catch (err) {
        ui.toast(err.message || "تعذّر إرسال الطلب", "err");
        ui.setBusy(subBtn, false);
      }
      return;
    }

    const joinBtn = e.target.closest("[data-join-class]");
    if (joinBtn) {
      ui.setBusy(joinBtn, true, "…");
      try {
        await api.requestClassJoin(joinBtn.dataset.joinClass, "");
        await load();
        ui.toast("طلب الانضمام اتبعت", "ok");
      } catch (err) {
        ui.toast(err.message || "تعذّر إرسال الطلب", "err");
        ui.setBusy(joinBtn, false);
      }
      return;
    }

    const pay = e.target.closest("[data-pay]");
    if (pay) {
      payKind = pay.dataset.pay;
      ui.qs("#payAmount").value = prof.myRequest?.price || 0;
      ui.qs("#payReference").value = "";
      ui.qs("#payNote").value = "";
      ui.qs("#payProof").value = "";
      ui.qs("#payMeta").textContent = `اشتراك ${kindLabel(payKind)} — ${money(prof.myRequest?.price || 0)}` +
        (prof.wallet ? ` · حوّل على محفظة المنصة: ${prof.wallet}` : "");
      ui.showError(ui.qs("#payError"), "");
      ui.qs("#payModal").hidden = false;
      return;
    }
  });

  document.addEventListener("submit", async (e) => {
    if (e.target.id !== "threadForm") return;
    e.preventDefault();
    const input = ui.qs("#threadInput");
    const text = input.value.trim();
    if (!text) return;
    try {
      await api.sendChatMessage(teacherId, text);
      input.value = "";
      await loadChat();
    } catch (err) {
      ui.toast(err.message || "تعذّر إرسال الرسالة", "err");
    }
  });

  ui.qs("#paySubmit").addEventListener("click", async () => {
    const btn = ui.qs("#paySubmit");
    const file = ui.qs("#payProof").files?.[0] || null;
    if (!file) return ui.showError(ui.qs("#payError"), "ارفع صورة التحويل");
    if (!prof?.myRequest) return ui.showError(ui.qs("#payError"), "مفيش طلب اشتراك موافق عليه");
    ui.setBusy(btn, true, "بيتبعت…");
    ui.showError(ui.qs("#payError"), "");
    try {
      await api.submitPayment({
        requestId: prof.myRequest.id || undefined,
        teacherId,
        amount: ui.qs("#payAmount").value,
        reference: ui.qs("#payReference").value.trim(),
        proofFile: file,
        note: ui.qs("#payNote").value.trim()
      });
      ui.qs("#payModal").hidden = true;
      await load();
      ui.toast("الإثبات اتبعت — استنى تأكيد الإدارة", "ok", 6000);
    } catch (err) {
      ui.showError(ui.qs("#payError"), err.message || "تعذّر إرسال الإثبات");
    } finally {
      ui.setBusy(btn, false);
    }
  });

  await load();
}
