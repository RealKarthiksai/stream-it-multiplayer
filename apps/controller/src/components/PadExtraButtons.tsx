import type { ControllerProfileExtraButton } from '../controls/profileLoader.js';

interface PadExtraButtonsProps {
  buttons: readonly ControllerProfileExtraButton[];
  onBit: (bit: number, down: boolean) => void;
}

/** Shoulder and menu buttons that do not fit the radial cluster (LB, RB, BACK). */
export function PadExtraButtons({ buttons, onBit }: PadExtraButtonsProps) {
  return (
    <>
      {buttons.map(({ label, bit }) => (
        <button
          key={bit}
          type="button"
          className="ctrl-btn ctrl-btn-compact"
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            onBit(bit, true);
          }}
          onPointerUp={() => onBit(bit, false)}
          onPointerCancel={() => onBit(bit, false)}
          data-testid={`pad-extra-${label.toLowerCase()}`}
        >
          {label}
        </button>
      ))}
    </>
  );
}
