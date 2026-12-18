const choices = document.querySelectorAll<HTMLButtonElement>("[data-sample]");
const samples = document.querySelectorAll<HTMLElement>("[data-brief]");
const container = document.getElementById("brief-examples")!;
const printBrief = document.querySelector<HTMLButtonElement>("#print-brief")!;

for (const choice of choices) {
  choice.addEventListener("click", () => {
    for (const sample of samples) {
      sample.hidden = sample.dataset.brief !== choice.dataset.sample;
    }
    for (const option of choices) {
      option.setAttribute("aria-pressed", String(choice === option));
    }
    if (
      matchMedia("(max-width: 760px)").matches &&
      container.getBoundingClientRect().top > innerHeight * 0.55
    ) {
      container.scrollIntoView({ block: "start" });
    }
  });
}
printBrief.addEventListener("click", () => window.print());
printBrief.hidden = false;
document.querySelector<HTMLElement>("#brief .examples")!.hidden = false;
