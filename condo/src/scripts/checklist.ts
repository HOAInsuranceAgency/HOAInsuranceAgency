function addTask(list: HTMLUListElement, task: string, description: string) {
  const item = document.createElement("li");
  const label = document.createElement("label");
  const box = document.createElement("input");
  box.type = "checkbox";
  const copy = document.createElement("span");
  const heading = document.createElement("b");
  heading.textContent = task;
  copy.append(heading, description);
  label.append(box, copy);
  item.append(label);
  list.append(item);
}

function prepareChecklist(trigger: HTMLButtonElement) {
  const id = trigger.dataset.checklist;
  const dialog = document.querySelector<HTMLDialogElement>("#checklist-" + id)!;
  const questions = Array.from(
    dialog.querySelectorAll<HTMLElement>("[data-question]"),
  );
  const result = dialog.querySelector<HTMLElement>("[data-result]")!;
  const list = dialog.querySelector<HTMLUListElement>(".todo")!;
  const controls = dialog.querySelector<HTMLElement>("[data-controls]")!;
  const next = dialog.querySelector<HTMLButtonElement>("[data-next]")!;
  const back = dialog.querySelector<HTMLButtonElement>("[data-back]")!;
  let step = 0;

  function fillList() {
    list.replaceChildren();
    for (const question of questions) {
      const selected =
        question.querySelector<HTMLInputElement>("input:checked")!;
      addTask(list, selected.dataset.task!, selected.dataset.detail!);
    }
    if (id === "owner") {
      addTask(
        list,
        "Ask for a written comparison",
        "Request a short summary of the coverage boundary, your limits and deductibles, and any questions that still need an answer.",
      );
    }
  }

  function goTo(index: number) {
    step = index;
    const finished = step === questions.length;
    questions.forEach((question, i) => (question.hidden = i !== step));
    controls.hidden = finished;
    result.hidden = !finished;
    if (finished) {
      fillList();
    } else {
      back.querySelector("span")!.textContent = step === 0 ? "Cancel" : "Back";
      next.querySelector("span")!.textContent =
        step === questions.length - 1 ? "See my checklist" : "Continue";
      next.disabled = !questions[step].querySelector("input:checked");
    }
    dialog.scrollTop = 0;
    const current = finished ? result : questions[step];
    current.querySelector("h2")!.focus({ preventScroll: true });
  }

  trigger.hidden = false;
  trigger.addEventListener("click", () => {
    dialog.showModal();
    goTo(0);
  });
  dialog.addEventListener("change", () => {
    if (step < questions.length)
      next.disabled = !questions[step].querySelector("input:checked");
  });
  next.addEventListener("click", () => goTo(step + 1));
  back.addEventListener("click", () =>
    step === 0 ? dialog.close() : goTo(step - 1),
  );
  dialog.querySelector("[data-edit]")!.addEventListener("click", () => goTo(0));
  dialog
    .querySelector("[data-print]")!
    .addEventListener("click", () => window.print());
  dialog
    .querySelector("[data-close]")!
    .addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    if (
      event.clientX < left ||
      event.clientX > right ||
      event.clientY < top ||
      event.clientY > bottom
    )
      dialog.close();
  });
  dialog.addEventListener("close", () => {
    for (const input of dialog.querySelectorAll<HTMLInputElement>(
      "input:checked",
    ))
      input.checked = false;
    list.replaceChildren();
    trigger.focus({ preventScroll: true });
  });
}

document
  .querySelectorAll<HTMLButtonElement>("[data-checklist]")
  .forEach(prepareChecklist);

// Also handle printing from the browser's menu when a completed list is open.
window.addEventListener("beforeprint", () => {
  document.body.classList.toggle(
    "print-list",
    Boolean(document.querySelector("dialog[open] [data-result]:not([hidden])")),
  );
});
window.addEventListener("afterprint", () =>
  document.body.classList.remove("print-list"),
);
