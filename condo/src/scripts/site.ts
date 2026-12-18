const menu = document.querySelector<HTMLButtonElement>(".pmc-menu")!;
const nav = document.querySelector<HTMLElement>("#primary-nav")!;

function setOpen(open: boolean) {
  menu.setAttribute("aria-expanded", String(open));
  menu.setAttribute(
    "aria-label",
    open ? "Close navigation" : "Open navigation",
  );
  nav.classList.toggle("open", open);
}

menu.addEventListener("click", () => setOpen(!nav.classList.contains("open")));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && nav.classList.contains("open")) {
    setOpen(false);
    menu.focus();
  }
});
document.addEventListener("click", (event) => {
  if (event.target instanceof Node && !menu.contains(event.target))
    setOpen(false);
});
document.addEventListener("focusin", (event) => {
  if (
    event.target instanceof Node &&
    !menu.contains(event.target) &&
    !nav.contains(event.target)
  )
    setOpen(false);
});
matchMedia("(max-width: 990px)").addEventListener("change", () =>
  setOpen(false),
);
