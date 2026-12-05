// Brauzer ichida ishlaydigan "agent bezagi": rangli hoshiya, nom yorlig'i,
// nomli kursor va "Ma'lumotlar yig'ilmoqda..." xabari.
// page.evaluate(overlayInit, cfg) bilan chaqiriladi — sayt CSP'si to'smaydi.
// Diqqat: bu funksiya brauzerda ishlaydi, tashqi o'zgaruvchilarga murojaat qilmang.

export function overlayInit(cfg) {
  const w = window;
  if (w.__ag && w.__ag.id === cfg.id) return;
  const old = document.getElementById("__ag_root");
  if (old) old.remove();

  const root = document.createElement("div");
  root.id = "__ag_root";
  root.style.cssText =
    "position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:Segoe UI,Roboto,Arial,sans-serif";
  root.innerHTML = `
    <style>
      #__ag_root *{box-sizing:border-box}
      @keyframes __agspin{to{transform:rotate(360deg)}}
      @keyframes __agpulse{0%,100%{opacity:1}50%{opacity:.55}}
      .__ag_mark{outline:3px solid ${cfg.color}!important;outline-offset:2px;background:${cfg.color}22!important;transition:background .3s}
    </style>
    <div style="position:absolute;inset:0;border:4px solid ${cfg.color};border-radius:2px"></div>
    <div style="position:absolute;top:0;left:50%;transform:translateX(-50%);background:${cfg.color};color:#111;
      font-weight:700;font-size:13px;padding:3px 12px;border-radius:0 0 10px 10px;box-shadow:0 2px 8px #0004">
      ${cfg.icon} ${cfg.name} — ${cfg.site}
    </div>
    <div id="__ag_toast" style="position:absolute;left:50%;top:42%;transform:translate(-50%,-50%);
      background:#1f2937f2;color:#fff;border-radius:14px;padding:14px 20px;min-width:300px;max-width:80%;
      display:flex;gap:14px;align-items:center;box-shadow:0 10px 30px #0006;transition:opacity .4s">
      <div id="__ag_spin" style="width:26px;height:26px;border-radius:50%;border:3px solid #ffffff33;
        border-top-color:${cfg.color};animation:__agspin .9s linear infinite;flex:none"></div>
      <div id="__ag_ok" style="display:none;width:26px;height:26px;border-radius:50%;background:#22c55e;
        color:#fff;font-weight:900;text-align:center;line-height:26px;flex:none">✓</div>
      <div>
        <div id="__ag_t" style="font-size:17px;font-weight:700;animation:__agpulse 1.6s infinite">Ma'lumotlar yig'ilmoqda...</div>
        <div id="__ag_s" style="font-size:12px;opacity:.8;margin-top:2px">${cfg.site}</div>
      </div>
    </div>
    <div id="__ag_cur" style="position:absolute;left:60%;top:30%;transition:left .7s cubic-bezier(.4,0,.2,1),top .7s cubic-bezier(.4,0,.2,1)">
      <svg width="26" height="30" viewBox="0 0 26 30" style="filter:drop-shadow(0 2px 3px #0007)">
        <path d="M2 2 L2 24 L8 18 L12 28 L16 26 L12 17 L21 17 Z" fill="${cfg.color}" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>
      </svg>
      <div style="position:absolute;left:20px;top:24px;background:${cfg.color};color:#111;font-size:12px;
        font-weight:700;padding:2px 8px;border-radius:8px;white-space:nowrap;box-shadow:0 2px 6px #0005">${cfg.name}</div>
    </div>`;
  (document.body || document.documentElement).appendChild(root);

  const $ = (id) => root.querySelector("#" + id);
  let lastMark = null;
  w.__ag = {
    id: cfg.id,
    status(t, s) {
      $("__ag_toast").style.opacity = "1";
      $("__ag_spin").style.display = "block";
      $("__ag_ok").style.display = "none";
      $("__ag_t").textContent = t;
      $("__ag_t").style.animation = "__agpulse 1.6s infinite";
      if (s !== undefined) $("__ag_s").textContent = s;
    },
    done(t, s) {
      $("__ag_spin").style.display = "none";
      $("__ag_ok").style.display = "block";
      $("__ag_t").textContent = t;
      $("__ag_t").style.animation = "none";
      if (s !== undefined) $("__ag_s").textContent = s;
    },
    hideToast() {
      $("__ag_toast").style.opacity = "0";
    },
    move(x, y) {
      const c = $("__ag_cur");
      c.style.left = Math.max(0, Math.min(innerWidth - 30, x)) + "px";
      c.style.top = Math.max(0, Math.min(innerHeight - 30, y)) + "px";
    },
    // Elementga kursorni olib borib, belgilab qo'yadi
    markEl(el) {
      if (!el) return false;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      if (lastMark) lastMark.classList.remove("__ag_mark");
      el.classList.add("__ag_mark");
      lastMark = el;
      setTimeout(() => {
        const r = el.getBoundingClientRect();
        w.__ag.move(r.left + Math.min(r.width * 0.3, 160), r.top + r.height / 2);
      }, 350);
      return true;
    },
    // Matn bo'lagini sahifadan topib, belgilaydi (window.find — Chrome'da ishlaydi)
    markText(snippet) {
      try {
        const sel = getSelection();
        sel.removeAllRanges();
        if (!w.find(snippet, false, false, true)) return false;
        const range = sel.rangeCount ? sel.getRangeAt(0) : null;
        if (!range) return false;
        const node = range.startContainer.parentElement;
        if (node) node.scrollIntoView({ block: "center", behavior: "smooth" });
        setTimeout(() => {
          const r = range.getBoundingClientRect();
          w.__ag.move(r.left + 20, r.top + r.height / 2);
        }, 350);
        return true;
      } catch {
        return false;
      }
    },
  };
}
