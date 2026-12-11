import React from 'react';

const VARIANT_STYLES = {
  header: {
    containerGap: '6px',
    hondaBoxHeight: '40px',
    hondaImgHeight: '30px',
    hondaPadding: '4px 10px',
    hondaRadius: '12px',
    hairportSize: '40px',
    borderWidth: '1.5px',
    shadow: '0 4px 12px -2px rgba(220, 38, 38, 0.14)'
  },
  mobile: {
    containerGap: '5px',
    hondaBoxHeight: '30px',
    hondaImgHeight: '22px',
    hondaPadding: '2px 6px',
    hondaRadius: '9px',
    hairportSize: '30px',
    borderWidth: '1px',
    shadow: '0 2px 6px rgba(220, 38, 38, 0.1)'
  },
  login: {
    containerGap: '8px',
    hondaBoxHeight: '52px',
    hondaImgHeight: '38px',
    hondaPadding: '5px 12px',
    hondaRadius: '14px',
    hairportSize: '52px',
    borderWidth: '1.5px',
    shadow: '0 10px 22px -6px rgba(220, 38, 38, 0.2), 0 4px 8px -2px rgba(0,0,0,0.05)'
  },
  compact: {
    containerGap: '6px',
    hondaBoxHeight: '38px',
    hondaImgHeight: '28px',
    hondaPadding: '3px 8px',
    hondaRadius: '10px',
    hairportSize: '38px',
    borderWidth: '1.5px',
    shadow: '0 2px 8px rgba(15, 23, 42, 0.08)'
  }
};

/**
 * Renders the paired Yash Honda + Hairport by Reda brand emblems side by side.
 */
export default function DualBrandLogos({ variant = 'header', className = '', style = {} }) {
  const s = VARIANT_STYLES[variant] || VARIANT_STYLES.header;

  return (
    <div
      className={`inline-flex items-center shrink-0 ${className}`.trim()}
      style={{ gap: s.containerGap, ...style }}
      aria-label="Yash Honda and Hairport by Reda logos"
    >
      <div
        style={{
          height: s.hondaBoxHeight,
          padding: s.hondaPadding,
          borderRadius: s.hondaRadius,
          backgroundColor: '#FFFFFF',
          border: `${s.borderWidth} solid #FECACA`,
          boxShadow: s.shadow,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0
        }}
        title="Yash Honda"
      >
        <img
          src="/honda-logo.png"
          alt="Yash Honda Logo"
          style={{ height: s.hondaImgHeight, width: 'auto', objectFit: 'contain', display: 'block' }}
        />
      </div>
      <div
        style={{
          width: s.hairportSize,
          height: s.hairportSize,
          borderRadius: '9999px',
          overflow: 'hidden',
          backgroundColor: '#FFFFFF',
          border: `${s.borderWidth} solid #D97706`,
          boxShadow: s.shadow,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0
        }}
        title="Hairport by Reda"
      >
        <img
          src="/hairport-logo.png"
          alt="Hairport by Reda Logo"
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      </div>
    </div>
  );
}
