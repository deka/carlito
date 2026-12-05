import { useEffect, useMemo, useRef } from 'react';
import type { InlinePreviewProps } from '../../preview/inlinePreviews';
import { useModelText } from '../../preview/useModelText';
import { useEditorStore } from '../../store/useEditorStore';

const renderDelayMs = 300;

/** Leading BOM/whitespace and `<!doctype …>`, which must stay first or the page renders in quirks mode. */
const doctypePrefix = /^﻿?\s*<!doctype[^>]*>/i;
const fragmentBase = '<base href="about:srcdoc">';

/**
 * A srcdoc document resolves relative URLs against the *parent* page, so
 * `href="#x"` would point at the app's own page and navigate the iframe away
 * instead of jumping to `#x`. Basing it on `about:srcdoc` keeps fragment links
 * (and CSS `:target`) inside the previewed document.
 */
export function withFragmentBase(source: string, extraHead = ''): string {
  const doctype = doctypePrefix.exec(source)?.[0] ?? '';
  return doctype + fragmentBase + extraHead + source.slice(doctype.length);
}

interface ScrollPosition {
  x: number;
  y: number;
}

const scrollMessageType = 'carlito-preview-scroll';

/**
 * Where each tab's preview was scrolled to. The iframe is rebuilt when its tab
 * comes back and reloaded on every edit; this puts the page back where it was.
 * Session-only, keyed by tab id, dropped when the tab closes.
 */
const scrollPositions = new Map<string, ScrollPosition>();

function rememberScroll(tabId: string, position: ScrollPosition): void {
  scrollPositions.set(tabId, position);
  const openTabs = new Set(useEditorStore.getState().tabs.map((tab) => tab.id));
  for (const id of scrollPositions.keys()) if (!openTabs.has(id)) scrollPositions.delete(id);
}

/**
 * The page cannot be read from outside (opaque origin), so a small script in it
 * reports its scroll position to Carlito and restores the one it is given, once
 * the DOM is ready and again after images and styles load and change its height.
 */
function scrollKeeperScript(initial: ScrollPosition | undefined): string {
  const target = initial ? JSON.stringify(initial) : 'null';
  return `<script>(() => {
  const target = ${target};
  const restore = () => { if (target) window.scrollTo(target.x, target.y); };
  if (target) {
    document.addEventListener('DOMContentLoaded', restore, { once: true });
    window.addEventListener('load', restore, { once: true });
  }
  let pending = false;
  window.addEventListener('scroll', () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      parent.postMessage({ type: '${scrollMessageType}', x: window.scrollX, y: window.scrollY }, '*');
    });
  }, { passive: true });
})();</script>`;
}

function isScrollMessage(data: unknown): data is ScrollPosition {
  if (typeof data !== 'object' || data === null) return false;
  const message = data as Record<string, unknown>;
  return (
    message.type === scrollMessageType &&
    typeof message.x === 'number' &&
    typeof message.y === 'number' &&
    Number.isFinite(message.x) &&
    Number.isFinite(message.y)
  );
}

/** Records the scroll positions this tab's iframe reports, ignoring every other frame. */
function useScrollMemory(tabId: string, iframeRef: React.RefObject<HTMLIFrameElement | null>): void {
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      if (event.source !== iframeRef.current?.contentWindow || !isScrollMessage(event.data)) return;
      rememberScroll(tabId, { x: event.data.x, y: event.data.y });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [tabId, iframeRef]);
}

/**
 * Inline HTML preview, rendered from the editor's text model so unsaved edits
 * show up. The sandboxed iframe gets an opaque origin: page scripts run but
 * cannot reach the app, open popups or navigate the window.
 */
export function HtmlPreview({ tab, onShowSource }: InlinePreviewProps) {
  const source = useModelText(tab.uri, renderDelayMs);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  useScrollMemory(tab.id, iframeRef);
  // Reads the remembered position when the document is (re)built, not on every scroll.
  const srcDoc = useMemo(
    () => withFragmentBase(source ?? '', scrollKeeperScript(scrollPositions.get(tab.id))),
    [source, tab.id],
  );
  return (
    <div className="html-preview">
      <div className="preview-toolbar">
        <span>Preview</span>
        <button type="button" className="preview-action" onClick={onShowSource}>
          Edit Source
        </button>
      </div>
      <iframe ref={iframeRef} title={tab.path} sandbox="allow-scripts" srcDoc={srcDoc} />
    </div>
  );
}
