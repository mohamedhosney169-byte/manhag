/* صفحة استعادة كلمة المرور */
import { api, BACKEND_MODE } from "../backend.js";
import * as ui from "../ui.js";

ui.initTheme();
ui.applyAppName();
ui.hydrateIcons();
ui.qs("#themeBtn")?.addEventListener("click", ui.toggleTheme);

const form = ui.qs("#resetForm");
const emailInput = ui.qs("#email");
const btn = ui.qs("#resetBtn");
const errorBox = ui.qs("#formError");
const card = ui.qs("#resetCard");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  ui.showError(errorBox, "");

  const email = emailInput.value.trim();
  if (!EMAIL_RE.test(email)) return ui.showError(errorBox, "اكتب بريد إلكتروني صحيح");

  ui.setBusy(btn, true, "بيتم الإرسال…");
  try {
    await api.sendPasswordReset(email);
    card.innerHTML = `
      <div class="center" style="padding:.5rem 0">
        <div class="stat__icon" style="margin:0 auto 1rem;width:56px;height:56px;border-radius:16px;background:var(--ok-soft);color:var(--ok)">
          ${ui.icon("mail")}
        </div>
        <h2>تم إرسال اللينك</h2>
        <p class="muted" style="max-width:38ch;margin:0 auto 1rem">
          لو البريد <strong dir="ltr">${ui.esc(email)}</strong> مسجّل عندنا، هتلاقي رسالة فيها لينك إعادة
          تعيين كلمة المرور. شوف صندوق الوارد ومجلد الرسائل غير المرغوبة.
        </p>
        ${BACKEND_MODE === "demo"
          ? `<p class="notice notice--warn small">في الوضع التجريبي مفيش إيميل بيتبعت فعليًا. لما تربط قاعدة البيانات الحقيقية اللينك هيوصل.</p>`
          : ""}
        <a class="btn btn--primary btn--block" href="index.html" style="margin-top:1rem">رجوع لتسجيل الدخول</a>
      </div>`;
  } catch (err) {
    ui.showError(errorBox, err.message || "تعذّر إرسال اللينك");
    ui.setBusy(btn, false);
  }
});
