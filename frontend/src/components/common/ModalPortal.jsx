import React from 'react';
import { createPortal } from 'react-dom';

/**
 * Renders overlay modals directly into document.body so they can never be
 * trapped inside page-level stacking contexts (e.g. relative z-10, overflow-hidden,
 * or transform containers) or clipped behind sticky headers.
 */
export default function ModalPortal({ children }) {
  if (typeof document === 'undefined' || !document.body) {
    return children;
  }
  return createPortal(children, document.body);
}
