/* صفحة الرصيد: ملخص الفلوس لكل دور + سجل الحركات */
import { api } from "../backend.js";
import { requireSession } from "../guard.js";
import * as ui from "../ui.js";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ allowPending: false });

if (session) {
  const me = session.profile;
  const role = me.role;

  ui.renderShell({
    active: "wallet",
    profile: me,
    title: "الرصيد",
    subtitle: role === "manager" ? "تحصيل المنصة ومستحقات المعلمين" : role === "teacher" ? "مستحقاتك من اشتراكات طلابك" : role === "parent" ? "مصروفات أبنائك" : "مدفوعاتك واشتراكاتك"
  });
  ui.hydrateIcons();

  const money = (n) => `${Number(n || 0).toLocaleString("en-US")} جنيه`;
  const kindText = (k) => (k === "session" ? "حصة" : "محتوى");
  const statusMeta = {
    pending: { label: "معلّق", cls: "pending" },
    paid: { label: "مدفوع", cls: "active" },
    rejected: { label: "مرفوض", cls: "rejected" },
    payout: { label: "محوّل", cls: "active" }
  };

  let ledgerFilter = "all";

  function statCard(icon, num, label, tone) {
    const style = tone ? `style="background:var(--${tone}-soft);color:var(--${tone})"` : "";
    return `<div class="stat"><div class="stat__icon" ${style}>${ui.icon(icon)}</div>
      <div><div class="stat__num">${num}</div><div class="stat__label">${label}</div></div></div>`;
  }

  /* ------------------------------ الملخص ------------------------------ */
  async function loadSummary() {
    const box = ui.qs("#walletStats");
    let s;
    ui.listState(box, { kind: "loading", title: "جاري تحميل الرصيد…" });
    try {
      s = await api.walletSummary();
    } catch (err) {
      ui.listState(box, { kind: "error", iconName: "chart", title: "تعذّر تحميل الرصيد", detail: err.message || "", retry: loadSummary });
      return;
    }
    ui.listReady(box);
    renderSummary(s);
  }

  function renderSummary(s) {
    const box = ui.qs("#walletStats");
    const extra = ui.qs("#walletExtra");

    if (s.role === "manager") {
      const t = s.totals || {};
      box.innerHTML = `<div class="grid grid--stats">
        ${statCard("chart", Number(t.confirmed || 0), "إجمالي المحصّل (جنيه)")}
        ${statCard("chart", Number(t.platform || 0), `نصيب المنصة (${Number(s.pct || 0)}%)`, "brand")}
        ${statCard("clock", Number(t.due || 0), "مستحق للمعلمين", "warn")}
        ${statCard("users", Number(t.paidOut || 0), "اتحوّل للمعلمين", "ok")}
        ${statCard("clock", Number(t.pending || 0), `مستني تأكيد (${Number(t.pendingCount || 0)} دفعة)`)}
      </div>`;
      extra.innerHTML = `<div class="notice notice--info"><span data-icon="info"></span><div>
        التحصيل على محفظة المنصة <strong dir="ltr">${ui.esc(s.wallet || "—")}</strong>، والنسبة الحالية <strong>${Number(s.pct || 0)}%</strong>.
        تقدر تغيّرها من <a href="settings.html">الإعدادات</a> أو من لوحة المدير — التغيير بيسري على الدفعات الجديدة بس.
      </div></div>`;
      ui.hydrateIcons();
      return;
    }

    if (s.role === "teacher") {
      box.innerHTML = `<div class="grid grid--stats">
        ${statCard("chart", Number(s.total || 0), "إجمالي اشتراكات طلابك")}
        ${statCard("chart", Number(s.share || 0), `نصيبك بعد نسبة المنصة ${Number(s.pct || 0)}%`, "brand")}
        ${statCard("users", Number(s.paidOut || 0), "اتحوّل لك", "ok")}
        ${statCard("clock", Number(s.due || 0), "لسه مستحق", "warn")}
        ${statCard("clock", Number(s.pending || 0), "دفعات مستنية تأكيد الإدارة")}
      </div>`;
      extra.innerHTML = `<div class="notice notice--info"><span data-icon="info"></span><div>
        عندك <strong>${Number(s.activeSubs || 0)}</strong> اشتراك ساري مع <strong>${Number(s.students || 0)}</strong> طالب.
        التحويلات بتتم على محفظتك من إدارة المنصة، وكل تحويل بيتسجل في السجل تحت.
      </div></div>`;
      ui.hydrateIcons();
      return;
    }

    if (s.role === "student") {
      const subs = s.subs || [];
      let credit = { balance: 0, entries: [] };
      api.myCredits().then((c) => { credit = c; renderCredit(c); }).catch(() => {});
      box.innerHTML = `<div class="grid grid--stats">
        ${statCard("chart", Number(s.paid || 0), "إجمالي اللي دفعته")}
        ${statCard("clock", Number(s.pending || 0), "دفعات مستنية التأكيد", "warn")}
        ${statCard("users", subs.filter((x) => x.canChat).length, "اشتراكات سارية", "ok")}
        <div id="creditStat"></div>
      </div>`;
      extra.innerHTML = subs.length ? `<div class="card">
        <div class="card__head"><div><h3>اشتراكاتك</h3></div></div>
        ${subs.map((x) => `
          <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.5rem 0">
            <div><strong class="small">${ui.esc(x.teacherName)}</strong>
              <div class="tiny muted">${kindText(x.kind)} · ${money(x.price)}${x.endsOn ? ` · لحد ${ui.fmtDate(x.endsOn)}` : ""}</div></div>
            <div>${x.canChat
              ? '<span class="badge badge--active">ساري</span>'
              : `<span class="badge badge--${x.status === "active" ? "pending" : "suspended"}">${x.status === "active" ? "منتهي" : "منتهي"}</span>`}</div>
          </div>`).join("")}
      </div>` : `<div class="card"><div class="empty">${ui.icon("chart")}<strong>مفيش اشتراكات</strong>اشتراكاتك هتظهر هنا.</div></div>`;
      return;
    }

    if (s.role === "parent") {
      const kids = s.children || [];
      box.innerHTML = `<div class="grid grid--stats">
        ${statCard("chart", Number(s.spent || 0), "إجمالي مصروفات أبنائك")}
        ${statCard("clock", Number(s.pending || 0), "دفعات مستنية التأكيد", "warn")}
        ${statCard("users", kids.length, "أبناء مربوطين", "ok")}
      </div>`;
      extra.innerHTML = kids.length ? `<div class="card">
        <div class="card__head"><div><h3>مصروفات كل ابن</h3></div></div>
        ${kids.map((c) => `
          <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.5rem 0">
            <div><strong class="small">${ui.esc(c.studentName)}</strong>
              <div class="tiny muted">${Number(c.activeSubs || 0)} اشتراك ساري${Number(c.pending) ? ` · ${money(c.pending)} مستني التأكيد` : ""}</div></div>
            <div><strong class="small">${money(c.total)}</strong></div>
          </div>`).join("")}
      </div>` : `<div class="card"><div class="empty">${ui.icon("users")}<strong>مفيش أبناء مربوطين</strong>اربط حساب ابنك من لوحة ولي الأمر.</div></div>`;
      return;
    }

    box.innerHTML = `<div class="card"><div class="empty">${ui.icon("info")}<strong>حسابك لسه مش مفعّل</strong>الرصيد بيظهر بعد ما الإدارة توافق على حسابك.</div></div>`;
    extra.innerHTML = "";
  }


  function renderCredit(c) {
    const box = ui.qs("#creditStat");
    if (!box) return;
    const bal = Number(c.balance || 0);
    box.innerHTML = `<div class="stat"><div class="stat__icon" style="background:var(--ok-soft);color:var(--ok)">${ui.icon("chart")}</div>
      <div><div class="stat__num">${bal}</div><div class="stat__label">رصيد دائن (جنيه)</div></div></div>`;
    const extra = ui.qs("#walletExtra");
    if (extra && bal > 0) {
      extra.insertAdjacentHTML("afterbegin", `<div class="notice notice--ok" style="margin-bottom:.7rem"><span data-icon="check"></span><div>
        عندك <strong>${bal} جنيه</strong> رصيد من حصص اتلغت — بيتخصم تلقائي من أي طلب اشتراك جديد.
      </div></div>`);
      ui.hydrateIcons();
    }
  }

  /* ------------------------------ سجل الحركات ------------------------------ */
  async function loadLedger() {
    const box = ui.qs("#ledgerList");
    let rows;
    ui.listState(box, { kind: "loading", title: "جاري تحميل السجل…" });
    try {
      rows = await api.walletLedger(ledgerFilter);
    } catch (err) {
      ui.listState(box, { kind: "error", iconName: "chart", title: "تعذّر تحميل السجل", detail: err.message || "", retry: loadLedger });
      return;
    }
    ui.listReady(box);

    if (!rows.length) {
      box.innerHTML = `<div class="empty">${ui.icon("chart")}<strong>مفيش حركات</strong>الحركات هتظهر هنا أول ما يحصل دفع أو تحويل.</div>`;
      return;
    }

    box.innerHTML = `<div class="table-wrap"><table class="table">
      <thead><tr>
        <th>التاريخ</th><th>الحركة</th><th>المبلغ</th><th>الحالة</th><th>الطالب</th><th>المعلم</th><th>مين عملها</th><th></th>
      </tr></thead>
      <tbody>
        ${rows.map((r) => {
          const st = statusMeta[r.status] || { label: r.status, cls: "" };
          const title = r.type === "payout" ? "تحويل للمعلم" : `دفعة ${kindText(r.kind)}`;
          return `<tr>
            <td data-label="التاريخ"><span class="small muted">${ui.fmtDateTime(r.ts)}</span></td>
            <td data-label="الحركة"><strong class="small">${title}</strong>${r.note ? `<div class="tiny muted">${ui.esc(r.note)}</div>` : ""}</td>
            <td data-label="المبلغ"><span class="small">${money(r.amount)}</span></td>
            <td data-label="الحالة"><span class="badge badge--${st.cls}">${st.label}</span></td>
            <td data-label="الطالب"><span class="small">${ui.esc(r.student_name || "—")}</span></td>
            <td data-label="المعلم"><span class="small">${ui.esc(r.teacher_name || "—")}</span></td>
            <td data-label="مين عملها"><span class="small muted">${ui.esc(r.actor_name || "—")}</span></td>
            <td data-label="إثبات">${r.proof_path
              ? `<button class="btn btn--ghost btn--sm" type="button" data-proof="${ui.esc(r.proof_path)}">صورة التحويل</button>`
              : ""}</td>
          </tr>`;
        }).join("")}
      </tbody>
    </table></div>`;
  }

  ui.qs("#ledgerFilter")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-ledger]");
    if (!btn) return;
    ledgerFilter = btn.dataset.ledger;
    ui.qsa("#ledgerFilter [data-ledger]").forEach((b) => {
      b.classList.toggle("btn--primary", b === btn);
      b.classList.toggle("btn--ghost", b !== btn);
    });
    loadLedger();
  });

  document.addEventListener("click", async (e) => {
    const proof = e.target.closest("[data-proof]");
    if (!proof) return;
    try {
      window.open(await api.paymentProofUrl(proof.dataset.proof), "_blank", "noopener");
    } catch (err) {
      ui.toast(err.message || "تعذّر فتح الصورة", "err");
    }
  });

  await Promise.all([loadSummary(), loadLedger()]);
}
