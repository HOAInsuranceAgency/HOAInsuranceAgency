/** ProtectMyCondo only. This is the public project ID, never an API credential. */
const project = "zv5wbob26i";
const origin = "https://www.protectmycondo.com";
const choiceKey = "pmc:session-insights:v1";
const lifetime = 180 * 24 * 60 * 60 * 1000;
const pages = new Set([
  "/", "/about-us/", "/carriers/", "/condo-insurance/", "/team/",
  "/unit-owners/", "/what-we-do/", "/why-choose-us/",
]);

// Both the built page and the actual address must qualify. A 404 can have the
// homepage canonical URL. Never collect query strings or arbitrary referrers.
export function publicPage(path: string) {
  return pages.has(path) || /^\/condo-insurance-[a-z-]+\/$/.test(path);
}

export function safeVisit(page: string, href: string, referrer: string) {
  if (!publicPage(page) || href !== origin + page) return false;
  if (!referrer) return true;
  try {
    const ref = new URL(referrer);
    return ref.href === ref.origin + "/" ||
      (ref.origin === origin && publicPage(ref.pathname) && ref.href === origin + ref.pathname);
  } catch { return false; }
}

type Choice = "allow" | "decline";
export function readChoice(value: string | null, now = Date.now()): Choice | null {
  const match = /^(allow|decline):(\d+)$/.exec(value ?? "");
  if (!match || +match[2] <= now || +match[2] > now + lifetime) return null;
  return match[1] as Choice;
}

type Tag = ((...args: unknown[]) => void) & { q?: (IArguments | ["stop"])[] };
type Client = Window & { clarity?: Tag };
const fields = "input, textarea, select, [contenteditable=true]";

function forgetCookies() {
  for (const name of ["_clck", "_clsk"]) {
    for (const scope of ["", "; Domain=protectmycondo.com"]) {
      document.cookie = name + "=; Path=/; Max-Age=0; Secure; SameSite=Lax" + scope;
    }
  }
}

export function setupInsights() {
  const client: Client = window;
  const panel = document.querySelector<HTMLElement>("[data-session-consent]");
  const preferences = document.querySelector<HTMLButtonElement>("[data-session-preferences]");
  if (!panel || !preferences || location.origin !== origin || window.top !== window.self) return;
  const close = panel.querySelector<HTMLButtonElement>("[data-session-close]")!;
  const page = document.body.dataset.sessionPage ?? "";
  const eligible = () => safeVisit(page, location.href, document.referrer);
  const blocked = () => (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
  const saved = () => {
    try { return readChoice(localStorage.getItem(choiceKey)); }
    catch { return null; }
  };
  let started = false;
  // A slow bootstrap can enqueue its own start after the visitor has already
  // withdrawn or entered a form. In that case never forward the start command.
  const stub: Tag = function () {
    if (started) (stub.q ??= []).push(arguments);
    else stub.q = [["stop"]];
  };
  let privateInteraction = false;
  let openedFromFooter = false;
  let dismissed = false;
  const hero = document.querySelector(".hero-lookup");

  // A short phone or landscape screen can put the address button underneath
  // the prompt. Leave it usable until the visitor scrolls past it.
  function positionPrompt() {
    if (openedFromFooter || dismissed || privateInteraction || started) return;
    const covered = !!hero && innerHeight < 700 && hero.getBoundingClientRect().bottom > innerHeight - 210;
    if (panel!.hidden !== covered) panel!.hidden = covered;
  }

  function stop() {
    if (!started) return;
    started = false;
    client.clarity?.("stop");
  }

  function rememberPrivateInteraction(event: Event) {
    if (!(event.target instanceof Element) || !event.target.matches(fields)) return;
    privateInteraction = true;
    if (!openedFromFooter) panel!.hidden = true;
    if (started) {
      const area = event.target.closest(".hero-lookup") ? "quote_start" :
        event.target.closest("#calculator") ? "calculator_start" : "contact_start";
      client.clarity?.("event", area);
      stop();
    }
  }

  function start() {
    if (started || privateInteraction || client.clarity || !eligible() || blocked() || saved() !== "allow") return;
    // Skip autofill, form restoration and typing before a late consent choice.
    if (document.activeElement?.matches(fields) || Array.from(document.querySelectorAll<HTMLInputElement>(
      "input, textarea, select"
    )).some(field => field.value)) return;

    started = true;
    client.clarity = stub;
    stub("consentv2", { ad_Storage: "denied", analytics_Storage: "granted" });
    const tag = document.createElement("script");
    tag.async = true;
    tag.referrerPolicy = "no-referrer";
    tag.src = "https://www.clarity.ms/tag/" + project;
    document.head.append(tag);
  }

  function dismiss() {
    panel!.hidden = true;
    dismissed = true;
    if (openedFromFooter) preferences!.focus({ preventScroll: true });
    openedFromFooter = false;
  }

  function choose(value: Choice) {
    dismiss();
    try { localStorage.setItem(choiceKey, value + ":" + (Date.now() + lifetime)); }
    catch {
      try { localStorage.removeItem(choiceKey); } catch { /* Storage unavailable. */ }
    }
    if (value === "allow" && saved() === "allow") start();
    else {
      stop();
      forgetCookies();
    }
  }

  function sync() {
    const choice = saved();
    if (blocked() || choice) dismissed = true;
    preferences!.hidden = blocked();
    if (blocked() || choice !== "allow") {
      stop();
      forgetCookies();
    }
    panel!.hidden = true;
    if (choice === "allow") start();
    else if (!choice && !blocked() && eligible()) positionPrompt();
  }

  preferences.addEventListener("click", () => {
    openedFromFooter = true;
    panel.hidden = false;
    panel.focus({ preventScroll: true });
  });
  panel.querySelector("[data-session-decline]")!.addEventListener("click", () => choose("decline"));
  panel.querySelector("[data-session-allow]")!.addEventListener("click", () => choose("allow"));
  close.addEventListener("click", dismiss);
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape") dismiss();
  });
  if (hero && !saved() && eligible() && !blocked()) {
    window.addEventListener("scroll", positionPrompt, { passive: true });
    window.addEventListener("resize", positionPrompt);
  }
  window.addEventListener("storage", e => {
    if (e.key === choiceKey || e.key === null) sync();
  });
  window.addEventListener("pageshow", event => { if (event.persisted) sync(); });

  // End recording before a visitor can type into an embedded form. Never
  // inspect field contents for events or resume recording later in this page.
  for (const type of ["focusin", "beforeinput", "input", "change"]) {
    document.addEventListener(type, rememberPrivateInteraction, true);
  }
  document.addEventListener("click", e => {
    if (!started || !(e.target instanceof Element)) return;
    const href = e.target.closest("a")?.getAttribute("href");
    if (href === "/quote/" || href === "/quote/condo/") client.clarity?.("event", "quote_start");
    else if (href === "/master-policy-review/") client.clarity?.("event", "review_click");
    else if (href?.startsWith("tel:")) client.clarity?.("event", "phone_click");
  }, true);
  sync();
}
