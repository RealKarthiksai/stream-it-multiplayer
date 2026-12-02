export function PhoneHud({ hp, meter, ammo }: { hp?: number; meter?: number; ammo?: number }) {
  return (
    <div className="phone-hud" aria-label="Controller status">
      {hp != null && <span>HP {hp}</span>}
      {meter != null && <span>SUPER {meter}%</span>}
      {ammo != null && <span>AMMO {ammo}</span>}
    </div>
  );
}
