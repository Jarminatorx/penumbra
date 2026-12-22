const sameShape = (old, next) => old.tagName === next.tagName && old.dataset.key === next.dataset.key && old.childElementCount === next.childElementCount;

function syncAttributes(old, next) {
  for (const { name, value } of next.attributes) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  // The person opens and shuts a details element, so its state stays theirs.
  for (const name of old.getAttributeNames()) if (name !== "open" && !next.hasAttribute(name)) old.removeAttribute(name);
}

/**
 * Bring `old` up to `next` and keep every element whose place holds the same thing: a new button under the pointer plays
 * its hover animation again, which shows as a flash. A kept element keeps its listeners, so they must read the state
 * when they run, or sit under an element whose `data-key` names what they were made for.
 */
export function redraw(old, next) {
  if (!sameShape(old, next)) {
    old.replaceWith(next);
    return;
  }
  syncAttributes(old, next);
  if (next.tagName === "TEXTAREA") {
    if (old.value !== next.value && old !== old.ownerDocument.activeElement) old.value = next.value;
  } else if (next.childElementCount) {
    const children = [...next.children];
    [...old.children].forEach((child, i) => redraw(child, children[i]));
  } else if (old.textContent !== next.textContent) {
    old.textContent = next.textContent;
  }
}
