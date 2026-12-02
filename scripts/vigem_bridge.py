"""
Optional Windows Virtual Xbox 360 / DS4 Gamepad Bridge for Pulse Arena.
Reads JSON lines on stdin from Node.js and forwards inputs to ViGEmBus via vgamepad.

Setup on Windows:
  1. Install ViGEmBus v1.22.0 driver
  2. pip install vgamepad
"""
import json
import sys

try:
    import vgamepad as vg
except ImportError:
    print(json.dumps({"status": "missing_vgamepad", "error": "Python package vgamepad not installed. Run: pip install vgamepad"}), flush=True)
    sys.exit(0)

BUTTON_MAP = {
    "A": vg.XUSB_BUTTON.XUSB_GAMEPAD_A,
    "B": vg.XUSB_BUTTON.XUSB_GAMEPAD_B,
    "X": vg.XUSB_BUTTON.XUSB_GAMEPAD_X,
    "Y": vg.XUSB_BUTTON.XUSB_GAMEPAD_Y,
    "LB": vg.XUSB_BUTTON.XUSB_GAMEPAD_LEFT_SHOULDER,
    "RB": vg.XUSB_BUTTON.XUSB_GAMEPAD_RIGHT_SHOULDER,
    "START": vg.XUSB_BUTTON.XUSB_GAMEPAD_START,
    "BACK": vg.XUSB_BUTTON.XUSB_GAMEPAD_BACK,
    "UP": vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_UP,
    "DOWN": vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_DOWN,
    "LEFT": vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_LEFT,
    "RIGHT": vg.XUSB_BUTTON.XUSB_GAMEPAD_DPAD_RIGHT,
}

pads = {}


def get_pad(slot: int):
    if slot not in pads:
        pads[slot] = vg.VX360Gamepad()
    return pads[slot]


try:
    # Probe creating slot 0 or verifying driver presence
    _probe = get_pad(0)
    print(json.dumps({"status": "ready", "message": "ViGEmBus VX360Gamepad bridge active"}), flush=True)
except Exception as exc:
    print(json.dumps({"status": "driver_error", "error": str(exc)}), flush=True)
    sys.exit(0)

for raw_line in sys.stdin:
    line = raw_line.strip()
    if not line:
        continue
    try:
        msg = json.loads(line)
        slot = int(msg.get("slot", 0))
        if slot < 0 or slot > 7:
            continue
        pad = get_pad(slot)
        lx = max(-1.0, min(1.0, float(msg.get("lx", 0.0))))
        ly = max(-1.0, min(1.0, float(msg.get("ly", 0.0))))
        rx = max(-1.0, min(1.0, float(msg.get("rx", 0.0))))
        ry = max(-1.0, min(1.0, float(msg.get("ry", 0.0))))
        # Y axis on XInput is inverted relative to browser screen coordinates
        pad.left_joystick_float(x_value_float=lx, y_value_float=-ly)
        pad.right_joystick_float(x_value_float=rx, y_value_float=-ry)

        buttons = msg.get("buttons", {})
        pad.left_trigger_float(value_float=1.0 if buttons.get("LT") else 0.0)
        pad.right_trigger_float(value_float=1.0 if buttons.get("RT") else 0.0)
        for name, xusb in BUTTON_MAP.items():
            if buttons.get(name):
                pad.press_button(button=xusb)
            else:
                pad.release_button(button=xusb)
        pad.update()
    except Exception:
        continue
