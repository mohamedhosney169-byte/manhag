/* ==========================================================================
   whiteboard.js — السبورة التفاعلية
   --------------------------------------------------------------------------
   بترسم على canvas: قلم حر، خط، مستطيل، دواير، نص، صورة.
   صفحات متعددة، تراجع/إعادة، وكل صفحة بتتحفظ (عناصرها JSON + صورة PNG).
   الطالب بيفتحها في وضع المشاهدة بس.
   ========================================================================== */

const COLORS = ["#0f172a", "#dc2626", "#2563eb", "#16a34a", "#f59e0b", "#7c3aed"];
const WIDTHS = [2, 4, 7, 12];

export function mountWhiteboard(host, opts) {
  const api = opts.api;
  const classId = opts.classId;
  const canEdit = !!opts.canEdit;

  let pages = [];
  let index = 0;
  let ops = [];
  let redo = [];
  let tool = "pen";
  let color = COLORS[0];
  let width = WIDTHS[1];
  let drawing = null;
  let dirty = false;

  const root = document.createElement("div");
  root.className = "wb";
  root.innerHTML = `
    <div class="wb__bar">
      <div class="wb__tools" ${canEdit ? "" : "hidden"}>
        <button class="btn btn--ghost btn--sm" type="button" data-wb-tool="pen">قلم</button>
        <button class="btn btn--ghost btn--sm" type="button" data-wb-tool="line">خط</button>
        <button class="btn btn--ghost btn--sm" type="button" data-wb-tool="rect">مستطيل</button>
        <button class="btn btn--ghost btn--sm" type="button" data-wb-tool="ellipse">دايرة</button>
        <button class="btn btn--ghost btn--sm" type="button" data-wb-tool="text">نص</button>
        <button class="btn btn--ghost btn--sm" type="button" data-wb-tool="image">صورة</button>
        <button class="btn btn--ghost btn--sm" type="button" data-wb-tool="eraser">ممحاة</button>
        <span class="wb__sep"></span>
        <span class="wb__colors">${COLORS.map((c) => `<button class="wb__dot" type="button" data-wb-color="${c}" style="background:${c}" aria-label="لون"></button>`).join("")}</span>
        <span class="wb__sep"></span>
        <span class="wb__widths">${WIDTHS.map((w, i) => `<button class="wb__w" type="button" data-wb-width="${w}" aria-label="سُمك">${i + 1}</button>`).join("")}</span>
        <span class="wb__sep"></span>
        <button class="btn btn--ghost btn--sm" type="button" data-wb-undo>تراجع</button>
        <button class="btn btn--ghost btn--sm" type="button" data-wb-redo>إعادة</button>
        <button class="btn btn--ghost btn--sm" type="button" data-wb-clear>مسح الصفحة</button>
      </div>
      <div class="wb__pages">
        <button class="btn btn--ghost btn--sm" type="button" data-wb-prev>السابقة</button>
        <span class="small" data-wb-pageno>صفحة 1</span>
        <button class="btn btn--ghost btn--sm" type="button" data-wb-next>التالية</button>
        <button class="btn btn--primary btn--sm" type="button" data-wb-new ${canEdit ? "" : "hidden"}>+ صفحة</button>
        <button class="btn btn--ok btn--sm" type="button" data-wb-save ${canEdit ? "" : "hidden"}>حفظ الصفحة</button>
        <button class="btn btn--danger btn--sm" type="button" data-wb-del ${canEdit ? "" : "hidden"}>حذف الصفحة</button>
      </div>
    </div>
    <div class="wb__stage">
      <canvas width="1200" height="700" data-wb-canvas></canvas>
    </div>
    <input type="file" accept="image/*" data-wb-file hidden>
  `;
  host.innerHTML = "";
  host.appendChild(root);

  const cv = root.querySelector("[data-wb-canvas]");
  const ctx = cv.getContext("2d");
  const fileInput = root.querySelector("[data-wb-file]");
  const q = (sel) => root.querySelector(sel);

  function setStatus(msg) {
    if (opts.onStatus) opts.onStatus(msg);
  }

  function drawAll() {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, cv.width, cv.height);
    for (const op of ops) drawOp(op);
    if (drawing) drawOp(drawing);
  }

  function drawOp(op) {
    ctx.save();
    ctx.strokeStyle = op.type === "eraser" ? "#ffffff" : op.color || "#0f172a";
    ctx.fillStyle = op.color || "#0f172a";
    ctx.lineWidth = op.type === "eraser" ? Math.max(10, op.width * 3) : op.width || 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (op.type === "pen" || op.type === "eraser") {
      const pts = op.pts || [];
      if (pts.length === 1) {
        ctx.beginPath();
        ctx.arc(pts[0][0], pts[0][1], ctx.lineWidth / 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (pts.length) {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.stroke();
      }
    } else if (op.type === "line") {
      ctx.beginPath();
      ctx.moveTo(op.x1, op.y1);
      ctx.lineTo(op.x2, op.y2);
      ctx.stroke();
    } else if (op.type === "rect") {
      ctx.strokeRect(op.x1, op.y1, op.x2 - op.x1, op.y2 - op.y1);
    } else if (op.type === "ellipse") {
      const rx = Math.abs(op.x2 - op.x1) / 2;
      const ry = Math.abs(op.y2 - op.y1) / 2;
      ctx.beginPath();
      ctx.ellipse((op.x1 + op.x2) / 2, (op.y1 + op.y2) / 2, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (op.type === "text") {
      ctx.font = `${Math.max(16, (op.width || 3) * 6)}px system-ui, sans-serif`;
      ctx.textBaseline = "top";
      ctx.fillText(op.text || "", op.x1, op.y1);
    } else if (op.type === "image" && op.img) {
      if (op._el) {
        ctx.drawImage(op._el, op.x1, op.y1, op.x2 - op.x1, op.y2 - op.y1);
      }
    }
    ctx.restore();
  }

  function pos(e) {
    const r = cv.getBoundingClientRect();
    return [
      Math.round(((e.clientX - r.left) / r.width) * cv.width),
      Math.round(((e.clientY - r.top) / r.height) * cv.height)
    ];
  }

  cv.addEventListener("pointerdown", (e) => {
    if (!canEdit) return;
    cv.setPointerCapture(e.pointerId);
    const [x, y] = pos(e);
    if (tool === "text") {
      const text = prompt("اكتب النص:");
      if (!text) return;
      ops.push({ type: "text", color, width, x1: x, y1: y, text });
      redo = [];
      dirty = true;
      drawAll();
      return;
    }
    if (tool === "image") {
      fileInput.click();
      return;
    }
    if (tool === "pen" || tool === "eraser") {
      drawing = { type: tool, color, width, pts: [[x, y]] };
    } else {
      drawing = { type: tool, color, width, x1: x, y1: y, x2: x, y2: y };
    }
    drawAll();
  });

  cv.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    const [x, y] = pos(e);
    if (drawing.pts) drawing.pts.push([x, y]);
    else { drawing.x2 = x; drawing.y2 = y; }
    drawAll();
  });

  cv.addEventListener("pointerup", () => {
    if (!drawing) return;
    ops.push(drawing);
    drawing = null;
    redo = [];
    dirty = true;
    drawAll();
  });

  fileInput.addEventListener("change", () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = cv.width * 0.6;
        const w = Math.min(maxW, img.width);
        const h = (img.height / img.width) * w;
        ops.push({ type: "image", img: reader.result, _el: img, x1: 60, y1: 60, x2: 60 + w, y2: 60 + h });
        redo = [];
        dirty = true;
        drawAll();
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });

  root.querySelectorAll("[data-wb-tool]").forEach((b) => b.addEventListener("click", () => {
    tool = b.dataset.wbTool;
    root.querySelectorAll("[data-wb-tool]").forEach((x) => x.classList.toggle("is-on", x === b));
  }));
  root.querySelectorAll("[data-wb-color]").forEach((b) => b.addEventListener("click", () => {
    color = b.dataset.wbColor;
    root.querySelectorAll("[data-wb-color]").forEach((x) => x.classList.toggle("is-on", x === b));
  }));
  root.querySelectorAll("[data-wb-width]").forEach((b) => b.addEventListener("click", () => {
    width = Number(b.dataset.wbWidth);
    root.querySelectorAll("[data-wb-width]").forEach((x) => x.classList.toggle("is-on", x === b));
  }));

  q("[data-wb-undo]").addEventListener("click", () => {
    if (!ops.length) return;
    redo.push(ops.pop());
    dirty = true;
    drawAll();
  });
  q("[data-wb-redo]").addEventListener("click", () => {
    if (!redo.length) return;
    ops.push(redo.pop());
    dirty = true;
    drawAll();
  });
  q("[data-wb-clear]").addEventListener("click", () => {
    if (!ops.length || !confirm("مسح كل اللي على الصفحة؟")) return;
    redo = ops.slice();
    ops = [];
    dirty = true;
    drawAll();
  });

  function serialize() {
    return ops.map((op) => {
      const copy = { ...op };
      delete copy._el;
      if (copy.type === "image" && copy.img && copy.img.length > 400000) copy.img = null;
      return copy;
    });
  }

  function hydrate(raw) {
    return (raw || []).map((op) => {
      if (op.type === "image" && op.img) {
        const img = new Image();
        img.src = op.img;
        return { ...op, _el: img };
      }
      return { ...op };
    });
  }

  function renderPager() {
    q("[data-wb-pageno]").textContent = `صفحة ${pages[index] ? pages[index].pageNo : 1} من ${Math.max(pages.length, 1)}`;
    q("[data-wb-prev]").disabled = index <= 0;
    q("[data-wb-next]").disabled = index >= pages.length - 1;
  }

  function loadPage() {
    const p = pages[index];
    ops = p ? hydrate(p.data && p.data.ops) : [];
    redo = [];
    dirty = false;
    if (p && p.title) setStatus(p.title);
    drawAll();
    renderPager();
  }

  async function refresh() {
    const res = await api.whiteboardPages(classId);
    pages = (res.pages || []).slice();
    if (!pages.length && canEdit) pages = [{ pageNo: 1, title: null, data: { ops: [] } }];
    index = Math.min(index, Math.max(pages.length - 1, 0));
    loadPage();
    root.querySelectorAll(".wb__tools, [data-wb-save], [data-wb-new], [data-wb-del]").forEach((el) => {
      if (!canEdit) el.hidden = true;
    });
  }

  q("[data-wb-prev]").addEventListener("click", () => {
    if (index <= 0) return;
    index -= 1;
    loadPage();
  });
  q("[data-wb-next]").addEventListener("click", () => {
    if (index >= pages.length - 1) return;
    index += 1;
    loadPage();
  });
  q("[data-wb-new]").addEventListener("click", () => {
    const nextNo = pages.reduce((m, p) => Math.max(m, p.pageNo), 0) + 1;
    pages.push({ pageNo: nextNo, title: null, data: { ops: [] } });
    index = pages.length - 1;
    loadPage();
    setStatus(`صفحة ${nextNo} جديدة — متنساش تحفظها`);
  });

  q("[data-wb-save]").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const p = pages[index] || { pageNo: 1 };
    btn.disabled = true;
    btn.textContent = "بيتحفظ…";
    try {
      const blob = await new Promise((res) => cv.toBlob(res, "image/png"));
      let imagePath = p.imagePath || null;
      try { imagePath = await api.uploadWhiteboardImage(classId, p.pageNo, blob); } catch (err) { imagePath = p.imagePath || null; }
      const saved = await api.saveWhiteboardPage(classId, p.pageNo, p.title, { ops: serialize() }, imagePath);
      p.imagePath = imagePath;
      p.data = { ops: serialize() };
      if (saved && saved.id) p.id = saved.id;
      dirty = false;
      setStatus("اتحفظت ✓");
    } catch (err) {
      setStatus(err.message || "تعذّر الحفظ");
    }
    btn.disabled = false;
    btn.textContent = "حفظ الصفحة";
  });

  q("[data-wb-del]").addEventListener("click", async (e) => {
    const p = pages[index];
    if (!p || !p.id) { setStatus("الصفحة دي لسه متحفظتش"); return; }
    if (!confirm("حذف الصفحة دي؟")) return;
    e.currentTarget.disabled = true;
    try {
      await api.deleteWhiteboardPage(p.id);
      pages.splice(index, 1);
      index = Math.max(0, index - 1);
      if (!pages.length) pages = [{ pageNo: 1, title: null, data: { ops: [] } }];
      loadPage();
      setStatus("اتحذفت");
    } catch (err) {
      setStatus(err.message || "تعذّر الحذف");
    }
    e.currentTarget.disabled = false;
  });

  tool = canEdit ? "pen" : "pen";
  root.querySelector('[data-wb-tool="pen"]')?.classList.add("is-on");
  root.querySelector(`[data-wb-color="${COLORS[0]}"]`)?.classList.add("is-on");
  root.querySelector(`[data-wb-width="${WIDTHS[1]}"]`)?.classList.add("is-on");

  return {
    refresh,
    isDirty: () => dirty,
    destroy: () => { host.innerHTML = ""; }
  };
}
