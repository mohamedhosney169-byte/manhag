/* ==========================================================================
   labs.js — المعمل: تجارب تفاعلية على canvas
   --------------------------------------------------------------------------
   تجربة ١: البندول البسيط (تغيير الطول والجاذبية ومشاهدة الزمن الدوري).
   تجربة ٢: قانون أوم (تغيير الجهد والمقاومة ومشاهدة التيار ولمعة المصباح).
   ========================================================================== */

function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* ------------------------------ بندول ------------------------------ */
function pendulumExperiment(host) {
  host.innerHTML = `
    <div class="card" style="margin-bottom:1rem">
      <div class="card__head">
        <div><h3>تجربة ١: البندول البسيط</h3><p class="muted small">اسحب الكرة بعيد وسيبها، وغيّر الطول والجاذبية وشوف الزمن الدوري.</p></div>
      </div>
      <div style="padding:0 1rem 1rem">
        <div class="lab__controls">
          <label class="field" style="margin:0">الطول (سم)
            <input class="input" type="range" min="20" max="200" value="100" data-pend-len>
            <span class="small" data-pend-len-val>100</span>
          </label>
          <label class="field" style="margin:0">الجاذبية (م/ث²)
            <input class="input" type="range" min="1.6" max="24.8" step="0.1" value="9.8" data-pend-g>
            <span class="small" data-pend-g-val>9.8</span>
          </label>
          <label class="field" style="margin:0">زاوية البداية (درجة)
            <input class="input" type="range" min="-68" max="68" value="24" data-pend-angle>
          </label>
          <button class="btn btn--primary btn--sm" type="button" data-pend-toggle aria-pressed="false">تشغيل</button>
          <button class="btn btn--ghost btn--sm" type="button" data-pend-reset>تصفير</button>
        </div>
        <div class="lab__readout">
          <span>الزمن الدوري النظري: <strong data-pend-t>—</strong> ث</span>
          <span>الزاوية اللحظية: <strong data-pend-a>—</strong>°</span>
        </div>
        <div class="lab__stage"><canvas width="900" height="420" role="img" aria-label="رسم حركة البندول" data-pend-canvas></canvas></div>
      </div>
    </div>`;

  const cv = host.querySelector("[data-pend-canvas]");
  const ctx = cv.getContext("2d");
  const lenInput = host.querySelector("[data-pend-len]");
  const gInput = host.querySelector("[data-pend-g]");
  const angleInput = host.querySelector("[data-pend-angle]");
  const lenVal = host.querySelector("[data-pend-len-val]");
  const gVal = host.querySelector("[data-pend-g-val]");
  const tOut = host.querySelector("[data-pend-t]");
  const aOut = host.querySelector("[data-pend-a]");
  const toggle = host.querySelector("[data-pend-toggle]");

  const PIVOT = { x: 450, y: 40 };
  const PX_PER_M = 170;
  let angle = Number(angleInput.value) * Math.PI / 180;      // radians
  let omega = 0;
  let running = false;
  let raf = null;
  let last = 0;

  const lengthM = () => Number(lenInput.value) / 100;
  const gravity = () => Number(gInput.value);

  function draw() {
    const L = lengthM();
    const g = gravity();
    const bx = PIVOT.x + Math.sin(angle) * L * PX_PER_M;
    const by = PIVOT.y + Math.cos(angle) * L * PX_PER_M;

    ctx.clearRect(0, 0, cv.width, cv.height);
    // خلفية وسقف
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(120, PIVOT.y);
    ctx.lineTo(780, PIVOT.y);
    ctx.stroke();
    // خط راسي مرجعي
    ctx.setLineDash([5, 6]);
    ctx.beginPath();
    ctx.moveTo(PIVOT.x, PIVOT.y);
    ctx.lineTo(PIVOT.x, PIVOT.y + 360);
    ctx.stroke();
    ctx.setLineDash([]);
    // الخيط
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(PIVOT.x, PIVOT.y);
    ctx.lineTo(bx, by);
    ctx.stroke();
    // الكرة
    ctx.beginPath();
    ctx.arc(bx, by, 18, 0, Math.PI * 2);
    ctx.fillStyle = "#2563eb";
    ctx.fill();
    ctx.strokeStyle = "#1d4ed8";
    ctx.stroke();
    // القوس
    ctx.strokeStyle = "#93c5fd";
    ctx.beginPath();
    ctx.arc(PIVOT.x, PIVOT.y, 70, Math.PI / 2 - Math.max(angle, 0), Math.PI / 2 - Math.min(angle, 0), true);
    ctx.stroke();

    const T = 2 * Math.PI * Math.sqrt(L / g);
    tOut.textContent = T.toFixed(2);
    aOut.textContent = (angle * 180 / Math.PI).toFixed(0);
  }

  function step(ts) {
    if (!running) return;
    if (!last) last = ts;
    const dt = Math.min((ts - last) / 1000, 0.05);
    last = ts;
    const L = lengthM();
    const g = gravity();
    const alpha = -(g / L) * Math.sin(angle);
    omega += alpha * dt;
    angle += omega * dt;
    draw();
    raf = requestAnimationFrame(step);
  }

  function start() {
    if (running) return;
    running = true;
    last = 0;
    toggle.textContent = "إيقاف";
    toggle.setAttribute("aria-pressed", "true");
    raf = requestAnimationFrame(step);
  }

  function stop() {
    running = false;
    toggle.textContent = "تشغيل";
    toggle.setAttribute("aria-pressed", "false");
    if (raf) cancelAnimationFrame(raf);
    raf = null;
  }

  toggle.addEventListener("click", () => { running ? stop() : start(); });
  host.querySelector("[data-pend-reset]").addEventListener("click", () => {
    stop();
    lenInput.value = lenInput.defaultValue;
    gInput.value = gInput.defaultValue;
    angleInput.value = angleInput.defaultValue;
    lenVal.textContent = lenInput.value;
    gVal.textContent = gInput.value;
    angle = Number(angleInput.value) * Math.PI / 180;
    omega = 0;
    draw();
  });
  angleInput.addEventListener("input", () => {
    stop();
    angle = Number(angleInput.value) * Math.PI / 180;
    omega = 0;
    draw();
  });
  lenInput.addEventListener("input", () => {
    lenVal.textContent = lenInput.value;
    draw();
  });
  gInput.addEventListener("input", () => {
    gVal.textContent = gInput.value;
    draw();
  });

  // سحب الكرة بالماوس/اللمس لتحديد الزاوية
  const setFromPointer = (e) => {
    const r = cv.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * cv.width;
    const y = ((e.clientY - r.top) / r.height) * cv.height;
    const dx = x - PIVOT.x;
    const dy = Math.max(20, y - PIVOT.y);
    angle = Math.atan2(dx, dy);
    angle = Math.max(-68 * Math.PI / 180, Math.min(68 * Math.PI / 180, angle));
    angleInput.value = String(Math.round(angle * 180 / Math.PI));
    omega = 0;
    draw();
  };
  let dragging = false;
  cv.addEventListener("pointerdown", (e) => { dragging = true; stop(); setFromPointer(e); cv.setPointerCapture(e.pointerId); });
  cv.addEventListener("pointermove", (e) => { if (dragging) setFromPointer(e); });
  cv.addEventListener("pointerup", () => { dragging = false; });
  cv.addEventListener("pointercancel", () => { dragging = false; });

  draw();
  return () => stop();
}

/* ------------------------------ أوم ------------------------------ */
function ohmExperiment(host) {
  host.innerHTML = `
    <div class="card">
      <div class="card__head">
        <div><h3>تجربة ٢: قانون أوم</h3><p class="muted small">غيّر الجهد والمقاومة وشوف التيار ولمعة المصباح — I = V ÷ R</p></div>
      </div>
      <div style="padding:0 1rem 1rem">
        <div class="lab__controls">
          <label class="field" style="margin:0">الجهد V (فولت)
            <input class="input" type="range" min="0" max="12" step="0.5" value="6" data-ohm-v>
            <span class="small" data-ohm-v-val>6</span>
          </label>
          <label class="field" style="margin:0">المقاومة R (أوم)
            <input class="input" type="range" min="1" max="20" step="1" value="6" data-ohm-r>
            <span class="small" data-ohm-r-val>6</span>
          </label>
        </div>
        <div class="lab__readout">
          <span>التيار I: <strong data-ohm-i>—</strong> أمبير</span>
          <span>القدرة P: <strong data-ohm-p>—</strong> وات</span>
        </div>
        <div class="lab__stage"><canvas width="900" height="360" role="img" aria-label="رسم الدائرة الكهربائية" data-ohm-canvas></canvas></div>
      </div>
    </div>`;

  const cv = host.querySelector("[data-ohm-canvas]");
  const ctx = cv.getContext("2d");
  const vIn = host.querySelector("[data-ohm-v]");
  const rIn = host.querySelector("[data-ohm-r]");
  const vVal = host.querySelector("[data-ohm-v-val]");
  const rVal = host.querySelector("[data-ohm-r-val]");
  const iOut = host.querySelector("[data-ohm-i]");
  const pOut = host.querySelector("[data-ohm-p]");

  function draw() {
    const V = Number(vIn.value);
    const R = Number(rIn.value);
    const I = V / R;
    const P = V * I;
    vVal.textContent = V.toFixed(1);
    rVal.textContent = R;
    iOut.textContent = I.toFixed(2);
    pOut.textContent = P.toFixed(1);

    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(0, 0, cv.width, cv.height);

    // السلك
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 3;
    ctx.strokeRect(150, 80, 600, 200);

    // البطارية
    ctx.fillStyle = "#fff";
    ctx.fillRect(135, 140, 30, 80);
    ctx.strokeStyle = "#334155";
    ctx.strokeRect(135, 140, 30, 80);
    ctx.fillStyle = "#0f172a";
    ctx.font = "16px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`${V.toFixed(1)}V`, 150, 120);

    // المقاومة
    ctx.fillStyle = "#fff";
    ctx.fillRect(400, 62, 120, 36);
    ctx.strokeStyle = "#334155";
    ctx.strokeRect(400, 62, 120, 36);
    ctx.fillStyle = "#0f172a";
    ctx.fillText(`${R}Ω`, 460, 55);

    // المصباح: اللمعة بتزيد مع القدرة
    const glow = Math.max(0, Math.min(1, P / 24));
    const cx = 450;
    const cy = 240;
    if (glow > 0.02) {
      const grd = ctx.createRadialGradient(cx, cy, 6, cx, cy, 70 + glow * 40);
      grd.addColorStop(0, `rgba(250, 204, 21, ${0.85 * glow})`);
      grd.addColorStop(1, "rgba(250, 204, 21, 0)");
      ctx.fillStyle = grd;
      ctx.beginPath();
      ctx.arc(cx, cy, 110, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, 34, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(250, 204, 21, ${0.15 + glow * 0.85})`;
    ctx.fill();
    ctx.strokeStyle = "#334155";
    ctx.stroke();

    // سهم التيار
    ctx.fillStyle = "#2563eb";
    ctx.font = "14px system-ui, sans-serif";
    ctx.fillText("I", 300, 70);
    ctx.beginPath();
    ctx.moveTo(330, 74);
    ctx.lineTo(350, 66);
    ctx.lineTo(350, 82);
    ctx.closePath();
    ctx.fill();
  }

  vIn.addEventListener("input", draw);
  rIn.addEventListener("input", draw);
  draw();
  return () => {};
}

export function mountLabs(host) {
  host.innerHTML = `
    <div class="card" style="margin-bottom:1rem">
      <div class="card__head">
        <div><h3>المعمل</h3><p class="muted small">تجارب تفاعلية جوه الصفحة — مفيش أدوات خارجية.</p></div>
      </div>
    </div>
    <div data-lab1 style="margin-bottom:1rem"></div>
    <div data-lab2></div>
    <div class="card" style="margin-top:1rem">
      <div class="card__head"><div><h3>اللي محتاج مرحلة تانية</h3></div></div>
      <div style="padding:0 1rem 1rem">
        <ul class="small muted" style="margin:0;padding-inline-start:1.1rem;line-height:1.9">
          <li>تجارب كيمياء حقيقية (تفاعلات وخلط محاليل) محتاجة محرك محاكاة منفصل.</li>
          <li>تجارب بتقيس من حسّاسات الموبايل (تسارع، بوصلة، صوت) محتاجة تصريح من المتصفح ومرحلة تانية.</li>
          <li>رسم بياني لنتايج الطلاب في التجربة وتسجيلها في قاعدة البيانات — نقدر نضيفها لما نتفق على شكلها.</li>
          <li>المعمل الحالي شغال على المتصفح، مفيش أي أدوات أو ملفات خارجية.</li>
        </ul>
      </div>
    </div>`;

  const stop1 = pendulumExperiment(host.querySelector("[data-lab1]"));
  const stop2 = ohmExperiment(host.querySelector("[data-lab2]"));

  return {
    pause: stop1,
    destroy: () => { if (stop1) stop1(); if (stop2) stop2(); }
  };
}
