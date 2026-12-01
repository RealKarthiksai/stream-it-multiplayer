"""
Optional Linux Virtual Gamepad Bridge (/dev/uinput via python-evdev) for Pulse Arena.
Reads JSON lines on stdin from Node.js and emits Xbox-360-style evdev/uinput events.

Setup on Linux:
  1. Ensure kernel module is loaded: sudo modprobe uinput
  2. Grant non-root access to /dev/uinput (udev rule or `sudo chmod 0666 /dev/uinput` / input group)
  3. pip install evdev
"""
import json
import sys

try:
    from evdev import AbsInfo, UInput, ecodes as e
except ImportError:
    print(
        json.dumps(
            {
                "status": "missing_evdev",
                "error": "Python package 'evdev' not installed. Run: pip install evdev",
            }
        ),
        flush=True,
    )
    sys.exit(0)

BUTTON_MAP = {
    "A": e.BTN_SOUTH,
    "B": e.BTN_EAST,
    "X": e.BTN_WEST,
    "Y": e.BTN_NORTH,
    "LB": e.BTN_TL,
    "RB": e.BTN_TR,
    "START": e.BTN_START,
    "BACK": e.BTN_SELECT,
}

STICK_ABS = AbsInfo(value=0, min=-32768, max=32767, fuzz=16, flat=128, resolution=0)
TRIG_ABS = AbsInfo(value=0, min=0, max=255, fuzz=0, flat=0, resolution=0)
HAT_ABS = AbsInfo(value=0, min=-1, max=1, fuzz=0, flat=0, resolution=0)

CAPABILITIES = {
    e.EV_KEY: list(BUTTON_MAP.values()),
    e.EV_ABS: [
        (e.ABS_X, STICK_ABS),
        (e.ABS_Y, STICK_ABS),
        (e.ABS_RX, STICK_ABS),
        (e.ABS_RY, STICK_ABS),
        (e.ABS_Z, TRIG_ABS),
        (e.ABS_RZ, TRIG_ABS),
        (e.ABS_HAT0X, HAT_ABS),
        (e.ABS_HAT0Y, HAT_ABS),
    ],
}

pads = {}


def create_pad(slot: int) -> UInput:
    return UInput(
        CAPABILITIES,
        name=f"Pulse Arena Virtual Pad {slot + 1}",
        vendor=0x045E,
        product=0x028E,
        version=0x0110,
        bustype=e.BUS_USB,
    )


def get_pad(slot: int) -> UInput:
    if slot not in pads:
        pads[slot] = create_pad(slot)
    return pads[slot]


def scale_axis(val: float) -> int:
    clamped = max(-1.0, min(1.0, float(val)))
    if clamped >= 0:
        return int(round(clamped * 32767))
    return int(round(clamped * 32768))


try:
    _probe = get_pad(0)
    print(
        json.dumps(
            {
                "status": "ready",
                "message": "Linux /dev/uinput Virtual Gamepad bridge active",
            }
        ),
        flush=True,
    )
except PermissionError:
    print(
        json.dumps(
            {
                "status": "driver_error",
                "error": "Permission denied opening /dev/uinput. Run `sudo modprobe uinput` and grant access via udev rule.",
            }
        ),
        flush=True,
    )
    sys.exit(0)
except Exception as exc:
    print(json.dumps({"status": "driver_error", "error": str(exc)}), flush=True)
    sys.exit(0)

try:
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
            lx = scale_axis(msg.get("lx", 0.0))
            ly = scale_axis(msg.get("ly", 0.0))
            rx = scale_axis(msg.get("rx", 0.0))
            ry = scale_axis(msg.get("ry", 0.0))

            pad.write(e.EV_ABS, e.ABS_X, lx)
            pad.write(e.EV_ABS, e.ABS_Y, ly)
            pad.write(e.EV_ABS, e.ABS_RX, rx)
            pad.write(e.EV_ABS, e.ABS_RY, ry)

            buttons = msg.get("buttons", {})
            pad.write(e.EV_ABS, e.ABS_Z, 255 if buttons.get("LT") else 0)
            pad.write(e.EV_ABS, e.ABS_RZ, 255 if buttons.get("RT") else 0)

            hat_x = (-1 if buttons.get("LEFT") else 0) + (1 if buttons.get("RIGHT") else 0)
            hat_y = (-1 if buttons.get("UP") else 0) + (1 if buttons.get("DOWN") else 0)
            pad.write(e.EV_ABS, e.ABS_HAT0X, hat_x)
            pad.write(e.EV_ABS, e.ABS_HAT0Y, hat_y)

            for name, code in BUTTON_MAP.items():
                pad.write(e.EV_KEY, code, 1 if buttons.get(name) else 0)

            pad.syn()
        except Exception:
            continue
finally:
    for pad in pads.values():
        try:
            pad.close()
        except Exception:
            pass
