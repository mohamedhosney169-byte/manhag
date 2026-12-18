/* صفحة الدعم الفني */
import { api } from "../backend.js";
import { APP, ROLES } from "../config.js";
import { requireSession } from "../guard.js";
import * as ui from "../ui.js";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ allowPending: true });

if (session) {
  const { profile } = session;
  ui.renderShell({
    active: "support",
    profile,
    title: "الدعم الفني",
    subtitle: ROLES[profile.role]?.label || "بانتظار الموافقة"
  });

  ui.hydrateIcons();

  /* ------------------------------ بيانات التواصل ------------------------------ */
  const mailCard = ui.qs("#mailCard");
  const mailValue = ui.qs("#mailValue");
  if (APP.supportEmail) {
    mailCard.href = `mailto:${APP.supportEmail}`;
    mailValue.textContent = APP.supportEmail;
  } else {
    mailCard.hidden = true;
  }

  if (APP.supportWhatsApp) {
    const waCard = ui.qs("#waCard");
    waCard.hidden = false;
    waCard.href = `https://wa.me/${APP.supportWhatsApp}`;
    waCard.target = "_blank";
    waCard.rel = "noopener";
    ui.qs("#waValue").textContent = `+${APP.supportWhatsApp}`;
  }

  if (APP.supportPhone) {
    const phoneCard = ui.qs("#phoneCard");
    phoneCard.hidden = false;
    phoneCard.href = `tel:${APP.supportPhone.replace(/\s+/g, "")}`;
    ui.qs("#phoneValue").textContent = APP.supportPhone;
  }

  /* ------------------------------ إرسال التذكرة ------------------------------ */
  const form = ui.qs("#supportForm");
  const btn = ui.qs("#supportBtn");
  const errorBox = ui.qs("#supportError");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    ui.showError(errorBox, "");

    const subject = ui.qs("#sSubject").value.trim();
    const message = ui.qs("#sMessage").value.trim();
    const category = ui.qs("#sCategory").value;

    if (subject.length < 3) return ui.showError(errorBox, "اكتب موضوع قصير للرسالة");
    if (message.length < 10) return ui.showError(errorBox, "اكتب تفاصيل أوضح (10 حروف على الأقل)");

    ui.setBusy(btn, true, "بيتم الإرسال…");
    try {
      await api.createTicket({ subject, category, message });
      form.reset();
      ui.toast("وصلت رسالتك، هنرد عليك في أقرب وقت", "ok", 5000);
    } catch (err) {
      ui.showError(errorBox, err.message || "تعذّر إرسال الرسالة");
    } finally {
      ui.setBusy(btn, false);
    }
  });
}
