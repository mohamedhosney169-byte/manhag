/* صفحة إنشاء حساب جديد */
import { api, BACKEND_MODE } from "../backend.js";
import { APP } from "../config.js";
import * as ui from "../ui.js";

ui.initTheme();
ui.applyAppName();
ui.hydrateIcons();
ui.wirePasswordToggles();
ui.qs("#themeBtn")?.addEventListener("click", ui.toggleTheme);

const form = ui.qs("#registerForm");
const errorBox = ui.qs("#formError");
const submitBtn = ui.qs("#registerBtn");
const usernameInput = ui.qs("#username");
const usernameHint = ui.qs("#usernameHint");
const passwordInput = ui.qs("#password");
const password2Input = ui.qs("#password2");

const USERNAME_RE = /^[a-zA-Z0-9._]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/* التحقق من توفر اسم المستخدم أثناء الكتابة */
let checkTimer = null;
usernameInput.addEventListener("input", () => {
  usernameInput.value = usernameInput.value.replace(/\s+/g, "");
  usernameHint.textContent = "حروف إنجليزية وأرقام ونقطة، من 3 لـ 20 حرف. ده اللي هتدخل بيه.";
  usernameHint.style.color = "";
  clearTimeout(checkTimer);
  const value = usernameInput.value.trim();
  if (!USERNAME_RE.test(value)) return;

  checkTimer = setTimeout(async () => {
    try {
      const free = await api.isUsernameAvailable(value);
      if (usernameInput.value.trim() !== value) return;
      usernameHint.textContent = free ? "الاسم متاح ✓" : "الاسم محجوز، جرّب اسم تاني";
      usernameHint.style.color = free ? "var(--ok)" : "var(--danger)";
    } catch (e) { /* تجاهل */ }
  }, 400);
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  ui.showError(errorBox, "");

  const fullName = ui.qs("#fullName").value.trim();
  const username = usernameInput.value.trim();
  const email = ui.qs("#email").value.trim();
  const phone = ui.qs("#phone").value.trim();
  const requestedRole = form.querySelector('input[name="requestedRole"]:checked')?.value || "student";
  const password = passwordInput.value;
  const password2 = password2Input.value;
  const terms = ui.qs("#terms").checked;

  if (fullName.length < 3) return ui.showError(errorBox, "اكتب الاسم الكامل (3 حروف على الأقل)");
  if (!USERNAME_RE.test(username)) return ui.showError(errorBox, "اسم المستخدم لازم يكون حروف إنجليزية أو أرقام أو نقطة، من 3 لـ 20 حرف");
  if (!EMAIL_RE.test(email)) return ui.showError(errorBox, "البريد الإلكتروني غير صحيح");
  if (password.length < APP.minPasswordLength) return ui.showError(errorBox, `كلمة المرور لازم تكون ${APP.minPasswordLength} حروف على الأقل`);
  if (password !== password2) return ui.showError(errorBox, "كلمتا المرور غير متطابقتين");
  if (!terms) return ui.showError(errorBox, "لازم توافق على استخدام البيانات داخل المنصة");

  ui.setBusy(submitBtn, true, "بيتم إنشاء الحساب…");
  try {
    const result = await api.register({ fullName, username, email, password, requestedRole, phone });
    showSuccess(result?.needsConfirmation === true);
  } catch (err) {
    ui.showError(errorBox, err.message || "تعذّر إنشاء الحساب");
    ui.setBusy(submitBtn, false);
  }
});

function showSuccess(needsConfirmation = false) {
  const card = ui.qs("#registerCard");
  const demoNote = BACKEND_MODE === "demo"
    ? `<p class="hint">في الوضع التجريبي الحساب محفوظ في المتصفح بس.</p>` : "";
  const confirmNote = needsConfirmation
    ? `<div class="notice notice--warn" style="text-align:start;margin-bottom:1rem">
         <span data-icon="mail"></span>
         <div>بعتنالك رسالة تأكيد على بريدك. افتحها واضغط على اللينك الأول، وبعدها سجّل الدخول.</div>
       </div>`
    : "";
  card.innerHTML = `
    <div class="center" style="padding:.5rem 0">
      <div class="stat__icon" style="margin:0 auto 1rem;width:56px;height:56px;border-radius:16px;background:var(--ok-soft);color:var(--ok)">
        ${ui.icon("check")}
      </div>
      <h2>تم إنشاء حسابك</h2>
      <p class="muted" style="max-width:38ch;margin:0 auto 1rem">
        طلبك اتبعت للمدير لمراجعة الدور. أول ما يتم قبوله هتفتح كل صفحات دورك،
        وفي الفترة دي تقدر تعدّل ملفك وإعداداتك.
      </p>
      ${confirmNote}
      ${demoNote}
      <a class="btn btn--primary btn--block" href="app/home.html">الدخول للمنصة</a>
      <a class="btn btn--ghost btn--block" href="index.html" style="margin-top:.5rem">رجوع لصفحة الدخول</a>
    </div>`;
  ui.hydrateIcons(card);
}
