export interface StickOutput {
  lx: number;
  ly: number;
}

export function applyStickResponse(
  lxInput: number,
  lyInput: number,
  deadzone: number,
  responseCurve: number,
  snap8: boolean,
): StickOutput {
  const magnitude = Math.hypot(lxInput, lyInput);
  if (magnitude < deadzone) return { lx: 0, ly: 0 };

  const scaledMagnitude = (magnitude - deadzone) / (1 - deadzone);
  const lx = lxInput / magnitude * scaledMagnitude;
  const ly = lyInput / magnitude * scaledMagnitude;

  if (!snap8) {
    const curvedMagnitude = Math.pow(Math.min(1, Math.max(0, scaledMagnitude)), responseCurve);
    return {
      lx: Number((lxInput / magnitude * curvedMagnitude).toFixed(4)),
      ly: Number((lyInput / magnitude * curvedMagnitude).toFixed(4)),
    };
  }

  const angle = Math.atan2(ly, lx);
  const snappedAngle = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
  const snapMagnitude = Math.min(1, scaledMagnitude);
  return {
    lx: Number((Math.cos(snappedAngle) * snapMagnitude).toFixed(4)),
    ly: Number((Math.sin(snappedAngle) * snapMagnitude).toFixed(4)),
  };
}
