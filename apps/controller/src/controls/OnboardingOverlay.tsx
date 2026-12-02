export function OnboardingOverlay({
  visible,
  onDismiss,
}: {
  visible: boolean;
  onDismiss: () => void;
}) {
  if (!visible) return null;
  return (
    <div className="onboarding-overlay" onPointerDown={onDismiss} role="dialog" aria-label="Controls guide">
      <div className="onboarding-card">
        <strong>Tap to act. Hold to charge.</strong>
        <span>The big red button is primary. Slide to abilities on the arc.</span>
        <button type="button" onPointerDown={(event) => { event.stopPropagation(); onDismiss(); }}>Skip</button>
      </div>
    </div>
  );
}
