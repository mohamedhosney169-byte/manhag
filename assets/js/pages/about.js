/* صفحة من نحن */
import { ROLES } from "../config.js";
import { requireSession } from "../guard.js";
import * as ui from "../ui.js";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ allowPending: true });

if (session) {
  const { profile } = session;
  ui.renderShell({
    active: "about",
    profile,
    title: "من نحن",
    subtitle: "المنصة وأدوارها"
  });

  const cards = Object.entries(ROLES).map(([key, role]) => `
    <div class="rolecard">
      <h3>${ui.icon(role.icon)} ${ui.esc(role.label)}</h3>
      <p>${ui.esc(role.desc)}</p>
    </div>`).join("");

  ui.qs("#roleCards").innerHTML = cards;
}
