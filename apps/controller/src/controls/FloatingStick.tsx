import type { CSSProperties, RefObject } from 'react';

export function FloatingStick({
  baseRef,
  knobRef,
  active,
  mirrored,
}: {
  baseRef: RefObject<HTMLDivElement | null>;
  knobRef: RefObject<HTMLDivElement | null>;
  active: boolean;
  mirrored: boolean;
}) {
  const style: CSSProperties = {
    '--ghost-x': mirrored ? '81.25%' : '18.75%',
  } as CSSProperties;
  return (
    <div className="movement-zone" style={style}>
      <div className="floating-stick-ghost" aria-hidden="true" />
      <div
        ref={baseRef}
        className={`floating-stick-base ${active ? 'active' : ''}`}
        data-testid="floating-stick"
      >
        <div ref={knobRef} className="floating-stick-knob" />
      </div>
    </div>
  );
}
