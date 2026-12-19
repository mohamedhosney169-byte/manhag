/* صفحة الاشتراكات والعروض (للمدير) */
import { api } from "../backend.js";
import { ROLES } from "../config.js";
import { requireSession } from "../guard.js";
import * as ui from "../ui.js";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ roles: ["manager"], allowPending: false });

if (session) {
  const me = session.profile;
  ui.renderShell({ active: "manager", profile: me, title: "الاشتراكات والعروض", subtitle: "خطط وخصومات وتفعيل يدوي" });
  ui.hydrateIcons();

  let plans = [];
  let offers = [];
  let subs = [];
  let users = [];
  let settings = { freeMode: false, freeModeNote: "" };

  /* ------------------------------ أدوات صغيرة ------------------------------ */
  const CURRENCY = { EGP: "ج.م", USD: "$", SAR: "ر.س", AED: "د.إ" };

  function money(value, currency = "EGP") {
    const n = Number(value || 0);
    const rounded = Math.round(n * 100) / 100;
    return `${rounded.toLocaleString("en-US")} ${CURRENCY[currency] || currency}`;
  }

  function localISO(date = new Date()) {
    const d = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return d.toISOString().slice(0, 10);
  }

  function addPeriod(startISO, period) {
    const d = new Date(`${startISO}T00:00:00`);
    if (period === "yearly") d.setFullYear(d.getFullYear() + 1);
    else d.setMonth(d.getMonth() + 1);
    return localISO(d);
  }

  const today = localISO();

  function offerState(offer) {
    if (!offer.isActive) return { key: "rejected", label: "موقوف" };
    if (offer.startsOn > today) return { key: "pending", label: "لم يبدأ" };
    if (offer.endsOn < today) return { key: "rejected", label: "منتهي" };
    return { key: "active", label: "ساري الآن" };
  }

  function offerActiveNow(offer) {
    return offer.isActive && offer.startsOn <= today && offer.endsOn >= today;
  }

  function subState(sub) {
    if (sub.status === "cancelled") return { key: "rejected", label: "ملغي" };
    if (sub.endsOn < today) return { key: "pending", label: "منتهي" };
    return { key: "active", label: "نشط" };
  }

  function userOf(uid) {
    return users.find((u) => u.meta.uid === uid);
  }

  /* ------------------------------ تحميل ------------------------------ */
  async function loadAll() {
    const [p, o, s, u, st] = await Promise.all([
      api.listPlans(), api.listOffers(), api.listSubscriptions(), api.listUsers(), api.getSettings()
    ]);
    plans = p; offers = o; subs = s; users = u; settings = st;
    renderFree();
    renderPlans();
    renderOffers();
    renderSubs();
    fillSelects();
  }

  /* ------------------------------ المنصة المجانية ------------------------------ */
  function renderFree() {
    ui.qs("#freeMode").checked = !!settings.freeMode;
    ui.qs("#freeNote").value = settings.freeModeNote || "";
    ui.qs("#freeState").innerHTML = settings.freeMode
      ? `<span class="badge badge--active">المنصة مجانية دلوقتي</span> — الاشتراكات مش مؤثرة على الدخول.`
      : `<span class="badge">الاشتراكات شغّالة</span> — الوصول بيتحدد بالاشتراك.`;
  }

  ui.qs("#freeMode").addEventListener("change", async (e) => {
    const input = e.currentTarget;
    const previous = !!settings.freeMode;
    try {
      settings = await api.saveSettings({ freeMode: input.checked, freeModeNote: ui.qs("#freeNote").value.trim() });
      renderFree();
      ui.toast(input.checked ? "المنصة بقت مجانية للجميع" : "رجعنا نظام الاشتراكات", "ok");
    } catch (err) {
      input.checked = previous;
      ui.toast(err.message || "تعذّر حفظ الإعداد", "err");
    }
  });

  ui.qs("#freeNote").addEventListener("change", async () => {
    try {
      settings = await api.saveSettings({ freeMode: !!settings.freeMode, freeModeNote: ui.qs("#freeNote").value.trim() });
      ui.toast("تم حفظ الملاحظة", "ok", 1600);
    } catch (err) {
      ui.toast(err.message || "تعذّر الحفظ", "err");
    }
  });

  /* ------------------------------ التابات ------------------------------ */
  ui.qsa(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      ui.qsa(".tab").forEach((t) => t.classList.toggle("is-active", t === tab));
      ui.qs("#tab-plans").hidden = tab.dataset.tab !== "plans";
      ui.qs("#tab-offers").hidden = tab.dataset.tab !== "offers";
      ui.qs("#tab-subs").hidden = tab.dataset.tab !== "subs";
      ui.qs("#tab-payments").hidden = tab.dataset.tab !== "payments";
      if (tab.dataset.tab === "payments") loadPayments();
    });
  });

  /* ------------------------------ مدفوعات المعلمين ------------------------------ */
  let allPaymentsList = [];

  async function loadPayments() {
    const body = ui.qs("#paymentsBody");
    ui.listState(body, { kind: "loading", title: "جاري تحميل المدفوعات…", columns: 7 });
    try {
      allPaymentsList = await api.allPayments();
    } catch (err) {
      ui.listState(body, { kind: "error", iconName: "chart", title: "تعذّر تحميل المدفوعات", detail: err.message || "", retry: loadPayments, columns: 7 });
      return;
    }
    ui.listReady(body);
    const pending = allPaymentsList.filter((p) => p.status === "submitted");
    const badge = ui.qs("#payCount");
    if (badge) badge.textContent = String(pending.length);

    if (!allPaymentsList.length) {
      body.innerHTML = `<tr><td colspan="7"><div class="empty">${ui.icon("chart")}<strong>مفيش مدفوعات</strong>لسه محدش دفع لمعلم.</div></td></tr>`;
      return;
    }
    body.innerHTML = allPaymentsList.map((p) => `
      <tr>
        <td data-label="الطالب"><strong class="small">${ui.esc(p.studentName)}</strong></td>
        <td data-label="المعلم"><span class="small">${ui.esc(p.teacherName)}</span></td>
        <td data-label="المبلغ"><span class="small">${Number(p.amount)} جنيه</span></td>
        <td data-label="النوع"><span class="small">${p.kind === "session" ? "حصة" : "محتوى"}</span></td>
        <td data-label="التاريخ"><span class="small muted">${ui.fmtDateTime(p.submittedAt)}</span></td>
        <td data-label="الحالة">${p.status === "confirmed"
          ? '<span class="badge badge--active">مؤكد</span>'
          : p.status === "rejected" ? '<span class="badge badge--rejected">مرفوض</span>'
          : '<span class="badge badge--pending">مستني تأكيد</span>'}</td>
        <td data-label="إجراءات">
          <div class="actions">
            ${p.proofPath ? `<button class="btn btn--ghost btn--sm" type="button" data-proof="${ui.esc(p.proofPath)}">صورة التحويل</button>` : ""}
            ${p.status === "submitted"
              ? `<button class="btn btn--ok btn--sm" type="button" data-confirm-pay="${p.id}">تأكيد</button>
                 <button class="btn btn--danger btn--sm" type="button" data-reject-pay="${p.id}">رفض</button>`
              : ""}
          </div>
        </td>
      </tr>`).join("");
  }

  ui.qs("#refreshPaymentsBtn").addEventListener("click", loadPayments);

  document.addEventListener("click", async (e) => {
    const proof = e.target.closest("[data-proof]");
    if (proof) {
      try { window.open(await api.paymentProofUrl(proof.dataset.proof), "_blank", "noopener"); }
      catch (err) { ui.toast(err.message || "تعذّر فتح الصورة", "err"); }
      return;
    }

    const confirmPay = e.target.closest("[data-confirm-pay]");
    const rejectPay = e.target.closest("[data-reject-pay]");
    if (confirmPay || rejectPay) {
      const btn = confirmPay || rejectPay;
      const id = confirmPay ? confirmPay.dataset.confirmPay : rejectPay.dataset.rejectPay;
      ui.setBusy(btn, true, "…");
      try {
        await api.confirmPayment(id, !!confirmPay, "");
        await loadPayments();
        ui.toast(confirmPay ? "تم تأكيد الدفعة والاشتراك اتفعّل" : "تم رفض الدفعة", "ok", 5000);
      } catch (err) {
        ui.toast(err.message || "تعذّر تحديث الدفعة", "err");
        ui.setBusy(btn, false);
      }
    }
  });

  /* ------------------------------ رسم الخطط ------------------------------ */
  function renderPlans() {
    ui.qs("#plansCount").textContent = String(plans.length);
    const body = ui.qs("#plansBody");
    if (!plans.length) {
      body.innerHTML = `<tr><td colspan="5"><div class="empty">${ui.icon("chart")}<strong>مفيش خطط لسه</strong>ابدأ بإضافة خطة اشتراك.</div></td></tr>`;
      return;
    }
    body.innerHTML = plans.map((p) => `
      <tr>
        <td data-label="الخطة">
          <strong>${ui.esc(p.name)}</strong>
          <div class="small muted">${ui.esc(p.description || "")}</div>
        </td>
        <td data-label="السعر"><strong>${money(p.price, p.currency)}</strong></td>
        <td data-label="الفترة">${p.period === "yearly" ? "سنوي" : "شهري"}</td>
        <td data-label="الحالة">${p.isActive
          ? '<span class="badge badge--active">مفعّلة</span>'
          : '<span class="badge badge--rejected">موقوفة</span>'}</td>
        <td data-label="إجراءات">
          <div class="actions">
            <button class="btn btn--ghost btn--sm" data-edit-plan="${p.id}">تعديل</button>
            <button class="btn ${p.isActive ? "btn--danger" : "btn--ok"} btn--sm" data-toggle-plan="${p.id}">
              ${p.isActive ? "إيقاف" : "تفعيل"}
            </button>
          </div>
        </td>
      </tr>`).join("");
  }

  /* ------------------------------ رسم العروض ------------------------------ */
  function renderOffers() {
    ui.qs("#offersCount").textContent = String(offers.length);
    const body = ui.qs("#offersBody");
    if (!offers.length) {
      body.innerHTML = `<tr><td colspan="6"><div class="empty">${ui.icon("bell")}<strong>مفيش عروض</strong>أضف عرض بخصم وتاريخ بداية ونهاية.</div></td></tr>`;
      return;
    }
    body.innerHTML = offers.map((o) => {
      const state = offerState(o);
      const plan = plans.find((p) => p.id === o.planId);
      const value = o.discountType === "percent" ? `${o.discountValue}%` : money(o.discountValue, plan?.currency);
      return `
        <tr>
          <td data-label="العرض"><strong>${ui.esc(o.title)}</strong></td>
          <td data-label="الخطة"><span class="small">${ui.esc(plan?.name || "—")}</span></td>
          <td data-label="الخصم"><strong>${value}</strong></td>
          <td data-label="المدة"><span class="small muted">${ui.esc(o.startsOn)} ← ${ui.esc(o.endsOn)}</span></td>
          <td data-label="الحالة"><span class="badge badge--${state.key}">${state.label}</span></td>
          <td data-label="إجراءات">
            <div class="actions">
              <button class="btn btn--ghost btn--sm" data-edit-offer="${o.id}">تعديل</button>
              <button class="btn ${o.isActive ? "btn--danger" : "btn--ok"} btn--sm" data-toggle-offer="${o.id}">
                ${o.isActive ? "إيقاف" : "تفعيل"}
              </button>
            </div>
          </td>
        </tr>`;
    }).join("");
  }

  /* ------------------------------ رسم الاشتراكات ------------------------------ */
  function renderSubs() {
    ui.qs("#subsCount").textContent = String(subs.length);
    const body = ui.qs("#subsBody");
    if (!subs.length) {
      body.innerHTML = `<tr><td colspan="6"><div class="empty">${ui.icon("user")}<strong>مفيش اشتراكات</strong>فعّل اشتراك لأي مستخدم من الزر فوق.</div></td></tr>`;
      return;
    }
    body.innerHTML = subs.map((s) => {
      const state = subState(s);
      const user = userOf(s.userId);
      return `
        <tr>
          <td data-label="المستخدم">
            <div class="cell-user">
              ${ui.avatarHTML(user)}
              <div>
                <strong>${ui.esc(user?.profile?.fullName || "مستخدم")}</strong>
                <span dir="ltr">@${ui.esc(user?.meta?.username || "—")}</span>
              </div>
            </div>
          </td>
          <td data-label="الخطة">
            <span class="small">${ui.esc(s.planName || "—")}</span>
            ${s.offerTitle ? `<div class="tiny muted">${ui.esc(s.offerTitle)}</div>` : ""}
          </td>
          <td data-label="المدة"><span class="small muted">${ui.esc(s.startsOn)} ← ${ui.esc(s.endsOn)}</span></td>
          <td data-label="المدفوع">
            <strong>${money(s.paidAmount, s.currency)}</strong>
            ${s.discountAmount ? `<div class="tiny muted">خصم ${money(s.discountAmount, s.currency)}</div>` : ""}
          </td>
          <td data-label="الحالة"><span class="badge badge--${state.key}">${state.label}</span></td>
          <td data-label="إجراءات">
            <div class="actions">
              ${s.status === "active" && s.endsOn >= today
                ? `<button class="btn btn--danger btn--sm" data-cancel-sub="${s.id}">إلغاء</button>`
                : `<span class="small muted">—</span>`}
            </div>
          </td>
        </tr>`;
    }).join("");
  }

  /* ------------------------------ قوائم الاختيار ------------------------------ */
  function fillSelects() {
    const activePlans = plans.filter((p) => p.isActive);
    ui.qs("#ofPlan").innerHTML = plans.map((p) =>
      `<option value="${p.id}">${ui.esc(p.name)} — ${money(p.price, p.currency)}</option>`).join("");

    ui.qs("#suPlan").innerHTML = activePlans.map((p) =>
      `<option value="${p.id}">${ui.esc(p.name)} — ${money(p.price, p.currency)}</option>`).join("");

    const people = users
      .filter((u) => u.status !== "rejected")
      .sort((a, b) => (a.profile?.fullName || "").localeCompare(b.profile?.fullName || "", "ar"));
    ui.qs("#suUser").innerHTML = people.map((u) =>
      `<option value="${u.meta.uid}">${ui.esc(u.profile?.fullName || u.meta.username)} (${ui.esc(ROLES[u.role]?.label || "بدون دور")})</option>`).join("");

    refreshOfferOptions();
  }

  function refreshOfferOptions() {
    const planId = ui.qs("#suPlan").value;
    const usable = offers.filter((o) => o.planId === planId && offerActiveNow(o));
    ui.qs("#suOffer").innerHTML = `<option value="">بدون عرض</option>` + usable.map((o) =>
      `<option value="${o.id}">${ui.esc(o.title)} — ${o.discountType === "percent" ? `${o.discountValue}%` : money(o.discountValue)}</option>`
    ).join("");
    updatePriceBox();
  }

  function updatePriceBox() {
    const plan = plans.find((p) => p.id === ui.qs("#suPlan").value);
    const offer = offers.find((o) => o.id === ui.qs("#suOffer").value);
    if (!plan) {
      ui.qs("#priceText").textContent = "اختار الخطة عشان يظهر السعر";
      return;
    }
    const list = Number(plan.price || 0);
    let discount = 0;
    if (offer) {
      discount = offer.discountType === "percent" ? (list * Number(offer.discountValue)) / 100 : Number(offer.discountValue);
    }
    discount = Math.max(0, Math.min(discount, list));
    const total = list - discount;

    ui.qs("#priceText").innerHTML = `
      السعر الأساسي: <strong>${money(list, plan.currency)}</strong>
      ${discount ? ` — خصم: <strong>${money(discount, plan.currency)}</strong>` : ""}
      — المطلوب: <strong>${money(total, plan.currency)}</strong>`;

    if (!ui.qs("#suPaid").dataset.touched) ui.qs("#suPaid").value = String(total);
  }

  /* ------------------------------ نوافذ ------------------------------ */
  function openModal(id) { ui.qs(`#${id}`).hidden = false; }
  function closeModal(id) { ui.qs(`#${id}`).hidden = true; }

  ui.qsa("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.close));
  });
  ui.qsa(".modal").forEach((m) => {
    m.addEventListener("click", (e) => { if (e.target === m) m.hidden = true; });
  });

  /* ----- الخطة ----- */
  ui.qs("#addPlanBtn").addEventListener("click", () => {
    ui.qs("#planForm").reset();
    ui.qs("#plId").value = "";
    ui.qs("#plActive").checked = true;
    ui.qs("#plPrice").value = "0";
    ui.qs("#plSort").value = "0";
    ui.qs("#planTitle").textContent = "خطة جديدة";
    ui.showError(ui.qs("#planError"), "");
    openModal("planModal");
    ui.qs("#plName").focus();
  });

  ui.qs("#plansBody").addEventListener("click", async (e) => {
    const editBtn = e.target.closest("[data-edit-plan]");
    const toggleBtn = e.target.closest("[data-toggle-plan]");

    if (editBtn) {
      const plan = plans.find((p) => p.id === editBtn.dataset.editPlan);
      if (!plan) return;
      ui.qs("#plId").value = plan.id;
      ui.qs("#plName").value = plan.name;
      ui.qs("#plDesc").value = plan.description || "";
      ui.qs("#plPrice").value = plan.price;
      ui.qs("#plPeriod").value = plan.period;
      ui.qs("#plSort").value = plan.sortOrder || 0;
      ui.qs("#plActive").checked = !!plan.isActive;
      ui.qs("#planTitle").textContent = "تعديل الخطة";
      ui.showError(ui.qs("#planError"), "");
      openModal("planModal");
    }

    if (toggleBtn) {
      const plan = plans.find((p) => p.id === toggleBtn.dataset.togglePlan);
      if (!plan) return;
      ui.setBusy(toggleBtn, true, "…");
      try {
        await api.setPlanActive(plan.id, !plan.isActive);
        await loadAll();
        ui.toast(plan.isActive ? "تم إيقاف الخطة" : "تم تفعيل الخطة", "ok");
      } catch (err) {
        ui.toast(err.message || "تعذّر التحديث", "err");
        ui.setBusy(toggleBtn, false);
      }
    }
  });

  ui.qs("#planForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errorBox = ui.qs("#planError");
    ui.showError(errorBox, "");
    const payload = {
      id: ui.qs("#plId").value || null,
      name: ui.qs("#plName").value.trim(),
      description: ui.qs("#plDesc").value.trim(),
      price: Number(ui.qs("#plPrice").value || 0),
      period: ui.qs("#plPeriod").value,
      sortOrder: Number(ui.qs("#plSort").value || 0),
      isActive: ui.qs("#plActive").checked
    };
    if (payload.name.length < 2) return ui.showError(errorBox, "اكتب اسم الخطة");
    if (payload.price < 0) return ui.showError(errorBox, "السعر ماينفعش يكون سالب");

    const btn = ui.qs("#planSubmit");
    ui.setBusy(btn, true, "بيتم الحفظ…");
    try {
      await api.savePlan(payload);
      closeModal("planModal");
      await loadAll();
      ui.toast("تم حفظ الخطة", "ok");
    } catch (err) {
      ui.showError(errorBox, err.message || "تعذّر الحفظ");
    } finally {
      ui.setBusy(btn, false);
    }
  });

  /* ----- العرض ----- */
  ui.qs("#addOfferBtn").addEventListener("click", () => {
    if (!plans.length) return ui.toast("أضف خطة الأول عشان تضيف عرض عليها", "err");
    ui.qs("#offerForm").reset();
    ui.qs("#ofId").value = "";
    ui.qs("#ofActive").checked = true;
    ui.qs("#ofValue").value = "10";
    ui.qs("#ofStart").value = today;
    ui.qs("#ofEnd").value = addPeriod(today, "monthly");
    ui.qs("#offerTitle").textContent = "عرض جديد";
    ui.showError(ui.qs("#offerError"), "");
    openModal("offerModal");
  });

  ui.qs("#offersBody").addEventListener("click", async (e) => {
    const editBtn = e.target.closest("[data-edit-offer]");
    const toggleBtn = e.target.closest("[data-toggle-offer]");

    if (editBtn) {
      const offer = offers.find((o) => o.id === editBtn.dataset.editOffer);
      if (!offer) return;
      ui.qs("#ofId").value = offer.id;
      ui.qs("#ofPlan").value = offer.planId || "";
      ui.qs("#ofTitle").value = offer.title;
      ui.qs("#ofValue").value = offer.discountValue;
      ui.qs("#ofType").value = offer.discountType;
      ui.qs("#ofStart").value = offer.startsOn;
      ui.qs("#ofEnd").value = offer.endsOn;
      ui.qs("#ofActive").checked = !!offer.isActive;
      ui.qs("#offerTitle").textContent = "تعديل العرض";
      ui.showError(ui.qs("#offerError"), "");
      openModal("offerModal");
    }

    if (toggleBtn) {
      const offer = offers.find((o) => o.id === toggleBtn.dataset.toggleOffer);
      if (!offer) return;
      ui.setBusy(toggleBtn, true, "…");
      try {
        await api.setOfferActive(offer.id, !offer.isActive);
        await loadAll();
        ui.toast(offer.isActive ? "تم إيقاف العرض" : "تم تفعيل العرض", "ok");
      } catch (err) {
        ui.toast(err.message || "تعذّر التحديث", "err");
        ui.setBusy(toggleBtn, false);
      }
    }
  });

  ui.qs("#offerForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errorBox = ui.qs("#offerError");
    ui.showError(errorBox, "");
    const payload = {
      id: ui.qs("#ofId").value || null,
      planId: ui.qs("#ofPlan").value,
      title: ui.qs("#ofTitle").value.trim(),
      discountType: ui.qs("#ofType").value,
      discountValue: Number(ui.qs("#ofValue").value || 0),
      startsOn: ui.qs("#ofStart").value,
      endsOn: ui.qs("#ofEnd").value,
      isActive: ui.qs("#ofActive").checked
    };
    if (!payload.planId) return ui.showError(errorBox, "اختار الخطة");
    if (payload.title.length < 2) return ui.showError(errorBox, "اكتب عنوان العرض");
    if (payload.discountValue <= 0) return ui.showError(errorBox, "قيمة الخصم لازم تكون أكبر من صفر");
    if (!payload.startsOn || !payload.endsOn) return ui.showError(errorBox, "حدّد تاريخ البداية والنهاية");
    if (payload.endsOn < payload.startsOn) return ui.showError(errorBox, "تاريخ النهاية لازم يكون بعد البداية");

    const btn = ui.qs("#offerSubmit");
    ui.setBusy(btn, true, "بيتم الحفظ…");
    try {
      await api.saveOffer(payload);
      closeModal("offerModal");
      await loadAll();
      ui.toast("تم حفظ العرض", "ok");
    } catch (err) {
      ui.showError(errorBox, err.message || "تعذّر الحفظ");
    } finally {
      ui.setBusy(btn, false);
    }
  });

  /* ----- تفعيل اشتراك ----- */
  ui.qs("#addSubBtn").addEventListener("click", () => openSubModal());

  function openSubModal(presetUserId = null) {
    if (!plans.filter((p) => p.isActive).length) return ui.toast("مفيش خطط مفعّلة. أضف خطة الأول.", "err");
    ui.qs("#subForm").reset();
    ui.qs("#suPaid").dataset.touched = "";
    fillSelects();
    ui.qs("#suStart").value = today;
    const firstPlan = plans.find((p) => p.isActive);
    if (firstPlan) ui.qs("#suPlan").value = firstPlan.id;
    ui.qs("#suEnd").value = addPeriod(today, firstPlan?.period || "monthly");
    if (presetUserId) ui.qs("#suUser").value = presetUserId;
    refreshOfferOptions();
    ui.showError(ui.qs("#subError"), "");
    openModal("subModal");
  }

  ui.qs("#suPlan").addEventListener("change", () => {
    const plan = plans.find((p) => p.id === ui.qs("#suPlan").value);
    const start = ui.qs("#suStart").value || today;
    ui.qs("#suEnd").value = addPeriod(start, plan?.period || "monthly");
    refreshOfferOptions();
  });
  ui.qs("#suOffer").addEventListener("change", updatePriceBox);
  ui.qs("#suStart").addEventListener("change", () => {
    const plan = plans.find((p) => p.id === ui.qs("#suPlan").value);
    ui.qs("#suEnd").value = addPeriod(ui.qs("#suStart").value || today, plan?.period || "monthly");
  });
  ui.qs("#suPaid").addEventListener("input", (e) => { e.currentTarget.dataset.touched = "1"; });

  ui.qs("#subForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errorBox = ui.qs("#subError");
    ui.showError(errorBox, "");

    const plan = plans.find((p) => p.id === ui.qs("#suPlan").value);
    const offer = offers.find((o) => o.id === ui.qs("#suOffer").value);
    const list = Number(plan?.price || 0);
    let discount = 0;
    if (offer) {
      discount = offer.discountType === "percent" ? (list * Number(offer.discountValue)) / 100 : Number(offer.discountValue);
    }
    discount = Math.max(0, Math.min(discount, list));

    const payload = {
      userId: ui.qs("#suUser").value,
      planId: ui.qs("#suPlan").value,
      offerId: offer?.id || null,
      offerTitle: offer?.title || null,
      startsOn: ui.qs("#suStart").value,
      endsOn: ui.qs("#suEnd").value,
      listPrice: list,
      discountAmount: discount,
      paidAmount: Number(ui.qs("#suPaid").value || 0),
      note: ui.qs("#suNote").value.trim()
    };

    if (!payload.userId) return ui.showError(errorBox, "اختار المستخدم");
    if (!payload.startsOn || !payload.endsOn) return ui.showError(errorBox, "حدّد مدة الاشتراك");
    if (payload.endsOn < payload.startsOn) return ui.showError(errorBox, "تاريخ النهاية لازم يكون بعد البداية");

    const btn = ui.qs("#subSubmit");
    ui.setBusy(btn, true, "بيتم التفعيل…");
    try {
      await api.activateSubscription(payload);
      closeModal("subModal");
      await loadAll();
      ui.qs('.tab[data-tab="subs"]').click();
      ui.toast("تم تفعيل الاشتراك", "ok");
    } catch (err) {
      ui.showError(errorBox, err.message || "تعذّر التفعيل");
    } finally {
      ui.setBusy(btn, false);
    }
  });

  ui.qs("#subsBody").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-cancel-sub]");
    if (!btn) return;
    if (!confirm("إلغاء الاشتراك؟ السجل بيفضل موجود بحالة «ملغي».")) return;
    ui.setBusy(btn, true, "…");
    try {
      await api.cancelPlatformSubscription(btn.dataset.cancelSub);
      await loadAll();
      ui.toast("تم إلغاء الاشتراك", "ok");
    } catch (err) {
      ui.toast(err.message || "تعذّر الإلغاء", "err");
      ui.setBusy(btn, false);
    }
  });

  /* ------------------------------ التشغيل ------------------------------ */
  try {
    await loadAll();
    const preset = new URLSearchParams(location.search).get("user");
    if (preset) openSubModal(preset);
  } catch (err) {
    console.error(err);
    ui.toast(err.message || "تعذّر تحميل البيانات", "err");
  }
}
