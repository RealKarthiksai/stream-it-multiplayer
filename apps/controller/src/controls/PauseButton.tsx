export function PauseButton({ onPause }: { onPause: () => void }) {
  return (
    <button type="button" className="pause-button" onPointerDown={(event) => {
      event.preventDefault();
      onPause();
    }} aria-label="Pause">
      <span aria-hidden="true">Ⅱ</span>
    </button>
  );
}
