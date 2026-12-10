import MarkdownIt from "markdown-it";

const markdown = new MarkdownIt({ html: false, linkify: true });
// Let users open images through Lunel without automatically fetching remote URLs.
markdown.renderer.rules.image = (tokens, index, options, env, renderer) => {
  const token = tokens[index];
  const src = markdown.utils.escapeHtml(String(token.attrGet("src") ?? ""));
  const alt = markdown.utils.escapeHtml(renderer.renderInlineAsText(token.children ?? [], options, env));
  return src ? '<a href="' + src + '">' + (alt || src) + '</a>' : alt;
};

export function attachEditorSurfaces({ editor, preview, baseSize, onLink, onZoom }: {
  editor: HTMLElement;
  preview: HTMLElement;
  baseSize: number;
  onLink: (url: string) => void;
  onZoom: () => void;
}) {
  const body = editor.parentElement!;
  const article = preview.querySelector("article")!;
  let scale = 1;
  let gesture: { distance: number; scale: number } | undefined;
  let pinching = false;
  let frame: number | undefined;
  let pendingScale = 1;
  let rendered: string | undefined;

  function applyScale(next: number) {
    if (scale === next) return;
    scale = next;
    body.style.setProperty("--editor-font-size", (baseSize * scale) + "px");
    body.style.setProperty("--preview-font-size", (Math.max(14, baseSize) * scale) + "px");
    if (preview.hidden) onZoom();
  }

  function distance(touches: TouchList) {
    return Math.hypot(touches[1].clientX - touches[0].clientX, touches[1].clientY - touches[0].clientY);
  }

  function suppress(event: TouchEvent) {
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
  }

  body.addEventListener("touchstart", (event) => {
    if (event.touches.length < 2) return;
    pinching = true;
    gesture = { distance: Math.max(1, distance(event.touches)), scale: pendingScale };
    suppress(event);
  }, { capture: true, passive: false });

  body.addEventListener("touchmove", (event) => {
    if (!pinching) return;
    suppress(event);
    if (!gesture || event.touches.length < 2) return;
    pendingScale = Math.min(3, Math.max(0.7, gesture.scale * distance(event.touches) / gesture.distance));
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      applyScale(pendingScale);
    });
  }, { capture: true, passive: false });

  const finish = (event: TouchEvent) => {
    if (!pinching) return;
    // Let CodeMirror receive touchend so it can clear its single-finger state.
    if (event.cancelable) event.preventDefault();
    if (event.touches.length < 2) gesture = undefined;
    if (event.touches.length === 0 || event.type === "touchcancel") pinching = false;
  };
  body.addEventListener("touchend", finish, { capture: true, passive: false });
  body.addEventListener("touchcancel", finish, { capture: true, passive: false });

  preview.addEventListener("click", (event) => {
    const url = (event.target as Element | null)?.closest("a")?.getAttribute("href");
    if (!url) return;
    event.preventDefault();
    onLink(url);
  });

  return {
    setPreview(enabled: boolean, value: string) {
      if (enabled && rendered !== value) {
        article.innerHTML = markdown.render(value);
        rendered = value;
      }
      if (preview.hidden === !enabled) return;
      preview.hidden = !enabled;
      editor.hidden = enabled;
      if (!enabled) onZoom();
    },
  };
}
