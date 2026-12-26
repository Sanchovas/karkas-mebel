import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export default function useAdminReorder(move, busy) {
  const gesture = useRef(null);
  const pendingFocus = useRef(null);
  const [drag, setDrag] = useState(null);

  const finish = useCallback(() => {
    const active = gesture.current;
    if (!active) return;
    gesture.current = null;
    cancelAnimationFrame(active.frame);
    if (active.handle.hasPointerCapture(active.pointerId)) {
      active.handle.releasePointerCapture(active.pointerId);
    }
    setDrag(null);
  }, []);

  useEffect(() => {
    function cancelOnEscape(event) {
      if (event.key !== 'Escape' || !gesture.current) return;
      event.preventDefault();
      finish();
    }

    window.addEventListener('keydown', cancelOnEscape, true);
    return () => {
      window.removeEventListener('keydown', cancelOnEscape, true);
      if (gesture.current) cancelAnimationFrame(gesture.current.frame);
    };
  }, [finish]);

  function rememberFocus(button) {
    if (document.activeElement === button) pendingFocus.current = button;
  }

  useLayoutEffect(() => {
    const button = pendingFocus.current;
    if (busy || !button) return;
    pendingFocus.current = null;
    if (document.activeElement !== button && document.activeElement !== document.body) return;
    const row = button.closest('[data-sort-id]');
    if (!row?.isConnected) return;
    const enabled = '[data-order-control]:not([aria-disabled="true"]):not(:disabled)';
    const target = button.matches(enabled) ? button : row.querySelector(enabled);
    target?.focus();
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [busy]);

  function targetAt(active) {
    const row = document.elementFromPoint(active.x, active.y)?.closest('[data-sort-id]');
    return row?.parentElement === active.list ? row.dataset.sortId : null;
  }

  function updateTarget(active) {
    const to = targetAt(active);
    setDrag((current) => current?.to === to ? current : { from: active.id, to });
  }

  function scrollAtEdge(active) {
    const edge = 56;
    const top = document.querySelector('.admin-header')?.getBoundingClientRect().bottom ?? 0;
    const distance = active.y < top + edge ? active.y - top - edge
      : Math.max(0, active.y - innerHeight + edge);
    if (distance) {
      window.scrollBy({ top: Math.max(-18, Math.min(18, distance / 4)), behavior: 'instant' });
      updateTarget(active);
    }
    active.frame = requestAnimationFrame(() => scrollAtEdge(active));
  }

  function handle(id, disabled) {
    return {
      onPointerDown(event) {
        if (disabled || gesture.current || !event.isPrimary || event.button !== 0) return;
        const handle = event.currentTarget;
        const list = handle.closest('[data-sort-id]').parentElement;
        handle.setPointerCapture(event.pointerId);
        gesture.current = {
          id, list, handle, pointerId: event.pointerId,
          startX: event.clientX, startY: event.clientY,
          dragging: false, frame: 0,
        };
      },
      onPointerMove(event) {
        const active = gesture.current;
        if (active?.pointerId !== event.pointerId) return;
        if (disabled) {
          finish();
          return;
        }
        active.x = event.clientX;
        active.y = event.clientY;
        if (!active.dragging) {
          if (Math.hypot(active.x - active.startX, active.y - active.startY) < 6) return;
          active.dragging = true;
          setDrag({ from: id, to: null });
          active.frame = requestAnimationFrame(() => scrollAtEdge(active));
        }
        updateTarget(active);
      },
      onPointerUp(event) {
        const active = gesture.current;
        if (active?.pointerId !== event.pointerId) return;
        active.x = event.clientX;
        active.y = event.clientY;
        const target = active.dragging && !disabled ? targetAt(active) : null;
        finish();
        if (target && target !== id) move(id, target);
      },
      onPointerCancel: finish,
      onLostPointerCapture: finish,
    };
  }

  function item(id) {
    return {
      'data-sort-id': id,
      'data-sort-state': drag?.from === id ? 'dragging' : drag?.to === id ? 'target' : undefined,
    };
  }

  return { handle, item, rememberFocus };
}
