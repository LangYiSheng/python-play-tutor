import { nextTick } from "vue";

export async function handleRadioGroupKeydown<T>(
  event: KeyboardEvent,
  options: readonly T[],
  currentIndex: number,
  onSelect: (value: T) => void,
) {
  let nextIndex = -1;
  if (event.key === "ArrowRight" || event.key === "ArrowDown") {
    nextIndex = (currentIndex + 1) % options.length;
  } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
    nextIndex = (currentIndex - 1 + options.length) % options.length;
  } else if (event.key === "Home") {
    nextIndex = 0;
  } else if (event.key === "End") {
    nextIndex = options.length - 1;
  }
  if (nextIndex < 0) return;

  const target = options[nextIndex];
  if (target === undefined) return;
  event.preventDefault();
  onSelect(target);

  const currentButton = event.currentTarget as HTMLElement | null;
  const group = currentButton?.closest('[role="radiogroup"]');
  await nextTick();
  const radios = group?.querySelectorAll<HTMLElement>('[role="radio"]');
  radios?.[nextIndex]?.focus();
}
