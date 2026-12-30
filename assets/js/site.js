// Opens and closes paper write-ups. Wide: in the right column. Narrower:
// inline, right under the paper's entry. The URL hash (#kwm) names the open one.
// Without JS the write-ups still open through CSS :target. The "js" class that
// switches that off is set here, not inline, so a browser too old to run this
// file keeps the CSS-only behavior instead of ending up with neither.
(() => {
  document.documentElement.classList.add("js");

  // the layout with a write-up column; keep in sync with site.css
  const docked = window.matchMedia("(min-width: 109em)");
  const reader = document.getElementById("reader");
  const scroll = reader.querySelector(".scroll");   // the write-up scrolls in here
  const list = document.querySelector(".list");
  const listScroll = list.querySelector(".scroll");   // and, docked, the list in here
  const me = document.querySelector(".me");
  const meScroll = me.querySelector(".scroll");   // and the left column in here, beside the list
  const boxes = [[reader, scroll], [list, listScroll], [me, meScroll]];
  let current = null;

  function sizeColumns() {
    // The write-up's box is no taller than the list's.
    if (docked.matches) reader.style.setProperty("--reader-column-limit", `${list.getBoundingClientRect().height}px`);
    // Each pane stops at its scrollbar, whose width site.css can't know.
    // (Nothing to measure where a column isn't a box: 0px.)
    boxes.forEach(([column, box]) => column.style.setProperty("--scrollbar", `${box.offsetWidth - box.clientWidth}px`));
    fades();
  }
  // A box's text fades out along the top edge once it has scrolled, and
  // along the bottom edge while there is more below (site.css).
  function fades() {
    boxes.forEach(([, box]) => {
      box.classList.toggle("scrolled", box.scrollTop > 0);
      box.classList.toggle("more", box.scrollTop + box.clientHeight < box.scrollHeight - 1);
    });
  }
  boxes.forEach(([, box]) => box.addEventListener("scroll", fades, { passive: true }));
  if (window.ResizeObserver) {
    new ResizeObserver(sizeColumns).observe(list);
    // What a box holds changes height without the box doing so: a write-up
    // as its math and figures draw or a tab switches, the list as a section
    // folds or a bibtex opens.
    const grown = new ResizeObserver(fades);
    [...scroll.querySelectorAll(".writeup"), ...listScroll.children, ...meScroll.children].forEach((el) => grown.observe(el));
  }
  window.addEventListener("resize", sizeColumns);
  sizeColumns();

  const writeup = (id) => {
    const el = id && document.getElementById(id);
    return el && el.classList.contains("writeup") ? el : null;
  };
  const entry = (id) => document.getElementById("p-" + id);
  const handle = (id) => entry(id).querySelector(".intro");

  function place(el) {
    (docked.matches ? scroll : entry(el.id)).appendChild(el);
  }

  function setHash(id) {
    try { history.replaceState(null, "", location.pathname + location.search + (id ? "#" + id : "")); } catch (e) {}   // Safari rate-limits it
  }

  function mark(id, isOpen) {
    writeup(id).classList.toggle("open", isOpen);
    entry(id).classList.toggle("is-open", isOpen);
    handle(id).setAttribute("aria-expanded", String(isOpen));
  }

  // A write-up shown without being asked for (see the end of this block) stays
  // out of the URL and the count. The tab keeps it while it is up, so a refresh
  // gives back what was on screen.
  let unasked = null;
  function remember(id) {
    if (id === unasked) return;
    unasked = id;
    try { sessionStorage.setItem("intro", id || ""); } catch (e) {}
  }

  function open(id, asked = true) {
    const el = writeup(id);
    if (!el) return;
    if (current) mark(current, false);
    const section = entry(id).closest("details");
    if (section) section.open = true;   // the entry may be in a folded section
    place(el);
    mark(id, true);
    reader.classList.add("is-open");
    current = id;
    if (docked.matches) {
      scroll.scrollTop = 0;
      sizeColumns();   // the scrollbar may have just appeared
    }
    remember(asked ? null : id);
    if (!asked) return;
    setHash(id);
    window.goatcounter?.count?.({ path: "write-up/" + id, title: id, event: true });
  }

  function close(clearHash = true) {
    if (!current) return;
    mark(current, false);
    reader.classList.remove("is-open");
    current = null;
    remember(null);
    if (clearHash) setHash("");
  }

  // Close, and put focus back on the entry if it was in the write-up (which is
  // now hidden). Inline: scroll back up to the entry if it's off screen.
  function closeAndReturn() {
    const id = current;
    if (!id) return;
    const wasInside = writeup(id).contains(document.activeElement) || reader.contains(document.activeElement);
    close();
    if (wasInside) handle(id).focus({ preventScroll: true });
    if (!docked.matches && entry(id).getBoundingClientRect().top < 0) entry(id).scrollIntoView();
  }

  const toggle = (id) => (id === current ? close() : open(id));

  // A click anywhere on an entry with a write-up toggles it, except on the
  // entry's own links and buttons, its bibtex box, the inline write-up
  // (one column), or while selecting text.
  function clickedEntry(target) {
    const li = target.closest(".paper[data-w]");
    if (!li || target.closest("a, button, pre, .writeup")) return null;
    if (String(window.getSelection()).trim()) return null;
    return li;
  }

  document.addEventListener("click", (e) => {
    // a modified click (open in a new tab, and so on) is the browser's
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const t = e.target;

    const navLink = t.closest(".mobile-nav a");
    if (navLink) {
      // Close before the browser scrolls, so inline content cannot shift the target.
      close(false);
      const section = document.getElementById(navLink.hash.slice(1));
      if (section?.matches("details.sec")) section.open = true;
      return;   // ordinary anchor navigation, including browser history
    }

    const intro = t.closest(".intro");
    const li = intro ? null : clickedEntry(t);
    if (intro || li) {
      e.preventDefault();
      toggle(intro ? intro.getAttribute("aria-controls") : li.dataset.w);
      return;
    }

    if (t.closest(".writeup .close, .reader-close .close")) {
      e.preventDefault();
      closeAndReturn();
      return;
    }

    const bib = t.closest(".bibbtn");
    if (bib) {
      const pre = document.getElementById(bib.getAttribute("aria-controls"));
      pre.hidden = !pre.hidden;
      bib.setAttribute("aria-expanded", String(!pre.hidden));
      const copy = bib.parentElement.querySelector(".copy");
      if (copy) copy.hidden = pre.hidden;
      return;
    }

    // Copies the BibTeX as plain text (textContent undoes the HTML escaping),
    // falling back to a selection copy where the Clipboard API is unavailable.
    const cp = t.closest(".copybtn");
    if (cp) {
      const pre = document.getElementById(cp.getAttribute("aria-controls"));
      const text = pre.textContent + "\n";
      const done = (ok) => {
        cp.textContent = ok ? "copied" : "press Ctrl+C";
        clearTimeout(cp.timer);
        cp.timer = setTimeout(() => { cp.textContent = "copy"; }, 1600);
      };
      const fallback = () => {
        const range = document.createRange();
        range.selectNodeContents(pre);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        let ok = false;
        try { ok = document.execCommand("copy"); } catch (_) {}
        if (ok) sel.removeAllRanges();
        done(ok);
      };
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => done(true), fallback);
      else fallback();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAndReturn();
  });

  const onLayoutChange = () => {
    if (current) place(writeup(current));
    sizeColumns();
  };
  if (docked.addEventListener) docked.addEventListener("change", onLayoutChange);
  else docked.addListener(onLayoutChange);   // Safari < 14

  window.addEventListener("hashchange", () => {
    const id = location.hash.slice(1);
    if (writeup(id)) open(id);
    else {
      close(false);   // preserve section anchors when leaving a write-up
      const section = document.getElementById(id);
      if (section?.matches("details.sec")) section.open = true;
    }
  });

  // A link to #id lands on the entry, not the write-up. Until loading is done
  // the browser scrolls to the write-up itself, so the hash waits till then.
  const start = location.hash.slice(1);
  if (writeup(start)) {
    open(start);
    setHash("");
    // Docked, the list scrolls in its own box, just far enough to show the
    // entry; one already in view stays put.
    const toEntry = () => entry(start).scrollIntoView(docked.matches ? { block: "nearest" } : undefined);
    toEntry();
    window.addEventListener("load", () => {
      toEntry();   // again, as the fonts may have reflowed the page
      setTimeout(() => { if (current === start) setHash(start); }, 0);   // WebKit scrolls just after this handler
    }, { once: true });
  } else if (!location.hash && docked.matches) {
    // With all three columns up and nothing asked for, the first write-up
    // shows, so that the third column is seen to exist. On a refresh, the
    // one the tab remembers, or none once it was closed.
    let seen = null;
    try { seen = sessionStorage.getItem("intro"); } catch (e) {}
    const id = seen === null ? scroll.querySelector(".writeup")?.id : seen;
    if (id) open(id, false);
  }
})();

// [night]/[day], [hide text] and [play]/[stop]. The theme follows the
// system until it is switched; [play] overrides a system request for
// reduced motion (qft.js). Both choices are kept in localStorage, and the
// inline script in default.html applies them before the page is drawn.
(() => {
  const root = document.documentElement;
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
  const isDark = () => (root.dataset.theme ? root.dataset.theme === "dark" : systemDark.matches);
  const buttons = (name) => document.querySelectorAll(`[data-switch="${name}"]`);

  // Photos (_config.yml). The first is in the HTML; each switch of theme moves
  // on to the next. Hovering shows another at random, and a click (a tap, on a
  // phone, where there is no hover) keeps the one shown, or picks one to keep.
  // Each photo is its own <img>, made once the page is up and then only hidden
  // or shown: a switch never waits on the network, whatever the cache headers
  // say, each file is fetched once, and saving one gives its own name.
  const photo = document.querySelector(".me .photo");
  const photos = photo && photo.dataset.photos ? photo.dataset.photos.split(",") : [];
  const manyPhotos = photos.length > 1;
  const imgs = [photo];
  function makePhotos() {
    if (imgs.length > 1) return;
    photos.slice(1).forEach((u) => {
      // not cloneNode: a copy would start fetching the first photo again
      const im = new Image(photo.width, photo.height);
      im.className = photo.className;
      im.alt = photo.alt;
      im.hidden = true;
      im.src = u;
      imgs[imgs.length - 1].after(im);
      imgs.push(im);
      if (im.decode) im.decode().catch(() => {});
    });
  }
  let resting = 0, shown = 0;
  function showPhoto(i) {
    makePhotos();
    imgs[shown].hidden = true;
    imgs[i].hidden = false;
    shown = i;
  }
  function restPhoto(i) {
    resting = i;
    showPhoto(i);
  }
  const another = () => (resting + 1 + Math.floor(Math.random() * (photos.length - 1))) % photos.length;
  const nextPhoto = () => restPhoto((resting + 1) % photos.length);
  if (manyPhotos) {
    // Listened for on the header: when one photo takes another's place under
    // the pointer, the move from one to the other is not a hover or a leave.
    const me = photo.closest(".me");
    const isPhoto = (el) => !!(el && el.classList && el.classList.contains("photo"));
    me.addEventListener("mouseover", (e) => {
      if (isPhoto(e.target) && !isPhoto(e.relatedTarget)) showPhoto(another());
    });
    me.addEventListener("mouseout", (e) => {
      if (isPhoto(e.target) && !isPhoto(e.relatedTarget)) showPhoto(resting);
    });
    me.addEventListener("click", (e) => {
      if (isPhoto(e.target)) restPhoto(shown !== resting ? shown : another());
    });
    if (document.readyState === "complete") makePhotos();
    else window.addEventListener("load", makePhotos, { once: true });
  }

  function label() {
    buttons("theme").forEach((b) => {
      b.textContent = isDark() ? "day" : "night";
    });
    buttons("motion").forEach((b) => {
      b.textContent = root.dataset.motion ? "stop" : "play";
    });
  }

  function toggleTheme() {
    const dark = !isDark();
    // a choice that matches the system is no choice: follow the system again
    const theme = dark === systemDark.matches ? null : dark ? "dark" : "light";
    if (theme) root.dataset.theme = theme;
    else delete root.dataset.theme;
    try {
      if (theme) localStorage.setItem("theme", theme);
      else localStorage.removeItem("theme");
    } catch (e) {}
    label();
    if (manyPhotos) nextPhoto();
  }

  function toggleMotion() {
    const on = !root.dataset.motion;
    if (on) root.dataset.motion = "on";
    else delete root.dataset.motion;
    try {
      if (on) localStorage.setItem("motion", "on");
      else localStorage.removeItem("motion");
    } catch (e) {}
    label();
  }

  let bareFrom = null;   // the button that hid the text, to return focus to
  function setBare(on, from) {
    root.classList.toggle("bare", on);
    if (on) {
      bareFrom = from;
      document.querySelector(".unbare").focus();
    } else if (bareFrom) {
      bareFrom.focus();
      bareFrom = null;
    }
  }

  // While the text is hidden, any click or Escape brings it back, and does
  // nothing else: these listeners capture, so the write-up's own (which close
  // it on a click outside or Escape) never see the event.
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-switch]");
    if (root.classList.contains("bare")) {
      e.stopPropagation();
      setBare(false);
    } else if (b && b.dataset.switch === "theme") {
      toggleTheme();
    } else if (b && b.dataset.switch === "motion") {
      toggleMotion();
    } else if (b && b.dataset.switch === "bare") {
      setBare(true, b);
    }
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && root.classList.contains("bare")) {
      e.stopPropagation();
      setBare(false);
    }
  }, true);

  const onSystemChange = () => {
    label();
    if (manyPhotos && !root.dataset.theme) nextPhoto();   // following the system
  };
  if (systemDark.addEventListener) systemDark.addEventListener("change", onSystemChange);
  else systemDark.addListener(onSystemChange);   // Safari < 14
  label();
})();

// A paper's hint (papers.yml) is a speech bubble that follows the pointer while
// it is over the entry, opening to the left or upward where it would leave the
// window (site.css). A click on the entry, away from its links, puts it away
// until the pointer leaves and returns. The bubble moves out to <body>, so
// that no column's stacking context can paint another column over it.
(() => {
  if (!window.matchMedia("(hover: hover)").matches) return;
  document.querySelectorAll(".paper > .hint").forEach((hint) => {
    const li = hint.parentElement;
    document.body.append(hint);
    let dismissed = false;
    let box = null;   // the bubble's size, and its offset from the pointer, measured once
    const hide = () => hint.classList.remove("on");
    li.addEventListener("mousemove", (e) => {
      if (dismissed) return;
      hint.style.setProperty("--x", `${e.clientX}px`);
      hint.style.setProperty("--y", `${e.clientY}px`);
      if (!box) {
        const r = hint.getBoundingClientRect();
        box = { w: r.width, h: r.height, off: r.left - e.clientX };
      }
      hint.classList.toggle("l", e.clientX + box.off + box.w > window.innerWidth - 8);
      hint.classList.toggle("u", e.clientY + box.off + box.h > window.innerHeight - 8);
      hint.classList.add("on");
    });
    li.addEventListener("mouseleave", () => {
      hide();
      dismissed = false;
    });
    li.addEventListener("click", (e) => {
      if (e.target.closest("a, button")) return;
      hide();
      dismissed = true;
    });
  });
})();

// Tabbed figures in write-ups: [k-WM] [next-step] above one visible pane
// (data-pane names the pane each tab opens). The k-WM method diagram also
// plays its inference: the next-step model's outputs appear one predictor
// call at a time, k-WM's all in one, and the predictor block flashes for each
// call. It plays when the diagram comes into view, on a tab switch, and on
// [replay]; with reduced motion the finished state shows at once.
(() => {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let timers = [];
  const stop = () => { timers.forEach(clearTimeout); timers = []; };
  const steps = (svg) => [...svg.querySelectorAll(".ms")].map((g) => g.dataset.ms);
  const isOutput = (id) => /^[cd][1-9]$/.test(id);   // the build steps after the inputs
  const show = (svg, id, on) => svg.querySelectorAll(`.ms[data-ms="${id}"]`).forEach((g) => g.classList.toggle("show", on));

  function reset(svg) {
    steps(svg).forEach((id) => show(svg, id, !isOutput(id)));
  }

  function play(svg) {
    stop();
    reset(svg);
    const outputs = steps(svg).filter(isOutput);
    if (reduced.matches) {
      outputs.forEach((id) => show(svg, id, true));
      return;
    }
    const block = svg.querySelector(".pulse-c, .pulse-d");   // the inference panel's predictor
    const pulse = () => {
      if (!block) return;
      block.classList.remove("pulse");
      void block.getBBox();   // restart the animation
      block.classList.add("pulse");
    };
    // the next-step steps alternate output, fed-back input, output, ...; a call per output
    outputs.forEach((id, j) => timers.push(setTimeout(() => {
      show(svg, id, true);
      if (j % 2 === 0) pulse();
    }, 400 + j * 550)));
  }

  const diagrams = document.querySelectorAll(".method");
  diagrams.forEach(reset);
  const played = new WeakSet();
  if (window.IntersectionObserver) {
    const seen = new IntersectionObserver((entries) => entries.forEach((en) => {
      if (!en.isIntersecting || played.has(en.target)) return;
      played.add(en.target);
      play(en.target);
    }), { threshold: 0.4 });
    diagrams.forEach((svg) => seen.observe(svg));
  } else {
    diagrams.forEach((svg) => steps(svg).forEach((id) => show(svg, id, true)));
  }

  document.querySelectorAll(".tabfig").forEach((fig) => {
    const tabs = [...fig.querySelectorAll("button.tab[data-pane]")];
    const panes = [...fig.querySelectorAll(".pane")];
    const shown = () => fig.querySelector(".pane:not([hidden]) .method");
    // For screen readers: the row is a tab list (its role is in the markup),
    // each button a tab that controls its pane, and the arrow keys move
    // between tabs, as they do in any tab list.
    tabs.forEach((tab) => {
      const pane = panes.find((p) => p.dataset.pane === tab.dataset.pane);
      tab.setAttribute("role", "tab");
      tab.id = `tab-${tab.dataset.pane}`;
      if (!pane) return;
      pane.id = `pane-${tab.dataset.pane}`;
      pane.setAttribute("role", "tabpanel");
      pane.setAttribute("aria-labelledby", tab.id);
      tab.setAttribute("aria-controls", pane.id);
    });
    fig.addEventListener("keydown", (e) => {
      const at = tabs.indexOf(e.target);
      const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (at < 0 || !step) return;
      e.preventDefault();
      const next = tabs[(at + step + tabs.length) % tabs.length];
      next.focus();
      next.click();
    });
    fig.addEventListener("click", (e) => {
      const tab = e.target.closest("button.tab");
      if (!tab) return;
      if (tab.dataset.pane) {
        tabs.forEach((t) => t.setAttribute("aria-selected", String(t === tab)));
        panes.forEach((p) => { p.hidden = p.dataset.pane !== tab.dataset.pane; });
      }
      const svg = shown();
      if (svg) {
        played.add(svg);
        play(svg);
      }
    });
  });
})();

// A click on "email" copies the address; mailto stays for modified clicks, no JS, or no clipboard.
(() => {
  document.querySelectorAll("a.email").forEach((a) => {
    let timer;
    a.addEventListener("click", (e) => {
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !navigator.clipboard) return;
      e.preventDefault();
      navigator.clipboard.writeText(a.href.replace(/^mailto:/, "")).then(() => {
        a.textContent = "copied";
        clearTimeout(timer);
        timer = setTimeout(() => { a.textContent = "email"; }, 1600);
      }, () => { location.href = a.href; });
    });
  });
})();
