import { onBeforeUnmount, ref, shallowRef, type Ref } from "vue";
import { draggedDepth } from "../../../../../shared/structuredQuestions";

interface DragPreview {
  from: number;
  to: number;
  outside: boolean;
  height: number;
  gapTop: number;
  ghostTop: number;
  shift: number;
  depth?: number;
}

/** Use the untransformed row boundaries, with a little slack at either edge.
 * A pointer on the centre of a row always moves the block to that row. */
function targetAt(rows: DOMRect[], from: number, y: number) {
  const boundary = rows.findIndex((row, index) =>
    y <= row.top + row.height * (index < from ? 0.65 : 0.35));
  if (boundary === -1) return rows.length - 1;
  return boundary > from ? boundary - 1 : boundary;
}

function scrollContainer(stack: HTMLElement) {
  for (let node = stack.parentElement; node; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight && /^(auto|scroll)$/.test(getComputedStyle(node).overflowY)) {
      return node;
    }
  }
  return null;
}

/** Keep all movement provisional until a matching pointerup inside the list.
 * No reorder of live nodes during the gesture, so capture and the draft stay intact. */
export function useOrderDrag(
  stack: Ref<HTMLElement | undefined>,
  commit: (from: number, to: number, depth?: number) => void,
  tap: (index: number) => void,
  readDepth?: (index: number) => number | undefined,
) {
  const preview = shallowRef<DragPreview>();
  const armed = ref(false);
  let stop: (() => void) | undefined;
  function cancel() {
    stop?.();
  }
  onBeforeUnmount(cancel);

  function begin(event: PointerEvent, from: number) {
    const list = stack.value;
    if (!list || armed.value || event.button !== 0 || event.isPrimary === false) return;
    const handle = event.currentTarget as HTMLElement;
    const rows = Array.from(list.querySelectorAll("li"), (row) => row.getBoundingClientRect());
    const source = rows[from];
    if (!source || rows.length < 2) return;
    const initial = list.getBoundingClientRect();
    const gap = rows[1]!.top - rows[0]!.bottom;
    const scroller = scrollContainer(list);
    const id = event.pointerId;
    const startDepth = readDepth?.(from);
    const events = new AbortController();
    const options = { signal: events.signal };
    let x = event.clientX, y = event.clientY;
    let frame = 0;
    event.preventDefault();
    armed.value = true;
    handle.setPointerCapture?.(id);

    function update() {
      const rect = list!.getBoundingClientRect();
      if (rect.width !== initial.width || rect.height !== initial.height) {
        cancel();
        return;
      }
      // Scroll moves the list in viewport coordinates, not the original anchor points.
      const localY = y - rect.top;
      const box = scroller?.getBoundingClientRect();
      const top = Math.max(0, box?.top ?? 0);
      const bottom = Math.min(window.innerHeight, box?.bottom ?? window.innerHeight);
      const outside = x < rect.left - 32 || x > rect.right + 32 ||
        y < Math.max(rect.top, top) - 46 || y > Math.min(rect.bottom, bottom) + 46;
      const to = outside ? from : targetAt(rows, from, localY + initial.top);
      const target = rows[to]!;
      const height = source!.height;
      preview.value = {
        from, to, outside, height,
        depth: startDepth === undefined || outside ? startDepth : draggedDepth(startDepth, x - event.clientX),
        gapTop: (to < from ? target.top : target.bottom - height) - initial.top,
        ghostTop: Math.max(0, Math.min(rect.height - 32, localY - 16)),
        shift: height + gap,
      };
      if (!scroller || frame || outside) return;
      const edge = Math.min(48, (bottom - top) / 4);
      const delta = y < top + edge ? y - top - edge : y > bottom - edge ? y - bottom + edge : 0;
      if (delta) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          const previous = scroller.scrollTop;
          scroller.scrollTop += Math.sign(delta) * Math.min(12, Math.ceil(Math.abs(delta) / 4));
          if (scroller.scrollTop !== previous) update();
        });
      }
    }

    function move(e: PointerEvent) {
      if (e.pointerId !== id) return;
      x = e.clientX;
      y = e.clientY;
      if (!preview.value && Math.hypot(x - event.clientX, y - event.clientY) < 5) return;
      update();
    }

    function finish(e: PointerEvent) {
      if (e.pointerId !== id) return;
      move(e);
      if (!armed.value) return;
      const drag = preview.value;
      cancel();
      if (!drag) tap(from);
      else if (!drag.outside && (drag.to !== from || drag.depth !== startDepth)) commit(from, drag.to, drag.depth);
    }
    function lost(e: PointerEvent) {
      if (e.pointerId === id) cancel();
    }

    stop = () => {
      stop = undefined;
      events.abort();
      if (frame) cancelAnimationFrame(frame);
      if (handle.hasPointerCapture?.(id)) handle.releasePointerCapture(id);
      preview.value = undefined;
      armed.value = false;
    };
    window.addEventListener("pointermove", move, options);
    window.addEventListener("pointerup", finish, options);
    window.addEventListener("pointercancel", lost, options);
    handle.addEventListener("lostpointercapture", lost, options);
    window.addEventListener("resize", cancel, options);
    window.addEventListener("blur", cancel, options);
    document.addEventListener("visibilitychange", cancel, options);
    window.addEventListener("scroll", () => { if (preview.value) update(); }, { ...options, capture: true });
  }
  return { preview, armed, begin, cancel };
}
