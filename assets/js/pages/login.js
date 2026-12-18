/* صفحة تسجيل الدخول */
import { api, BACKEND_MODE } from "../backend.js";
import * as ui from "../ui.js";

ui.initTheme();
ui.applyAppName();
ui.hydrateIcons();
ui.wirePasswordToggles();

const form = ui.qs("#loginForm");
const identifierInput = ui.qs("#identifier");
const passwordInput = ui.qs("#password");
const rememberInput = ui.qs("#remember");
const loginBtn = ui.qs("#loginBtn");
const formError = ui.qs("#formError");
const googleBtn = ui.qs("#googleBtn");
const demoBox = ui.qs("#demoBox");

const completeModal = ui.qs("#completeModal");
const completeForm = ui.qs("#completeForm");
const completeBtn = ui.qs("#completeBtn");
const cError = ui.qs("#cError");

ui.qs("#themeBtn")?.addEventListener("click", ui.toggleTheme);

if (BACKEND_MODE === "demo") demoBox.hidden = false;

/* لو فيه جلسة مفتوحة بالفعل: للرئيسية، أو نكمّل بياناته لو داخل بجوجل أول مرة */
api.ready().then(async (user) => {
  if (!user) return;
  try {
    const profile = await api.getProfile(user.uid);
    if (profile) location.replace("app/home.html");
    else openComplete();
  } catch (err) {
    console.error(err);
  }
});

function openComplete() {
  completeModal.hidden = false;
  ui.qs("#cFullName")?.focus();
}

/* ------------------------------ وجهة ما بعد الدخول ------------------------------ */
function goNext() {
  const params = new URLSearchParams(location.search);
  const next = params.get("next");
  if (next && /^[\w.-]+\.html$/.test(next)) {
    location.replace(`app/${next}`);
  } else {
    location.replace("app/home.html");
  }
}

/* ------------------------------ الدخول ------------------------------ */
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  ui.showError(formError, "");

  const identifier = identifierInput.value.trim();
  const password = passwordInput.value;

  if (!identifier) return ui.showError(formError, "اكتب اسم المستخدم أو البريد الإلكتروني");
  if (!password) return ui.showError(formError, "اكتب كلمة المرور");

  ui.setBusy(loginBtn, true, "بيدخل…");
  try {
    await api.signInWithPassword(identifier, password, rememberInput.checked);
    goNext();
  } catch (err) {
    ui.showError(formError, err.message || "تعذّر تسجيل الدخول");
    ui.setBusy(loginBtn, false);
  }
});

/* ------------------------------ الدخول بجوجل ------------------------------ */
googleBtn.addEventListener("click", async () => {
  ui.showError(formError, "");
  ui.setBusy(googleBtn, true, "بيتم الاتصال بجوجل…");
  try {
    const result = await api.signInWithGoogle();
    if (result?.redirected) return;               // الصفحة بتتنقل لجوجل دلوقتي
    if (result?.needsSignup) {
      ui.setBusy(googleBtn, false);
      openComplete();
      return;
    }
    goNext();
  } catch (err) {
    ui.showError(formError, err.message || "تعذّر الدخول بجوجل");
    ui.setBusy(googleBtn, false);
  }
});

/* استكمال بيانات حساب جوجل */
completeForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  ui.showError(cError, "");
  const fullName = ui.qs("#cFullName").value.trim();
  const phone = ui.qs("#cPhone").value.trim();
  const requestedRole = completeForm.querySelector('input[name="cRole"]:checked')?.value || "student";

  if (fullName.length < 3) return ui.showError(cError, "اكتب الاسم الكامل");

  ui.setBusy(completeBtn, true, "بيتم الإنشاء…");
  try {
    await api.completeGoogleSignup({ fullName, requestedRole, phone });
    goNext();
  } catch (err) {
    ui.showError(cError, err.message || "تعذّر استكمال التسجيل");
    ui.setBusy(completeBtn, false);
  }
});
