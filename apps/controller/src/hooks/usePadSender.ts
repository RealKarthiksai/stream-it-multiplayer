import { useCallback, useEffect, useRef } from 'react';
import { BUTTON_NAMES, buttonMask } from '../../../../shared/library/inputFrame.js';
import {
  NEUTRAL_PAD,
  PadFrameSender,
  type PadSendResult,
  type PadState,
} from '../utils/PadFrameSender.js';

interface PadSenderOptions {
  enabled: boolean;
  channelOpen: boolean;
  send: (state: PadState) => PadSendResult;
}

/** Drives a PadFrameSender from requestAnimationFrame and returns the pad's state callback. */
export function usePadSender({ enabled, channelOpen, send }: PadSenderOptions) {
  const sendRef = useRef(send);
  sendRef.current = send;
  const senderRef = useRef<{ submit: (state: PadState) => void; resync: () => void } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const sender = new PadFrameSender((state) => sendRef.current(state));
    let handle: number | null = null;
    const schedule = () => {
      handle ??= requestAnimationFrame((now) => {
        handle = null;
        if (sender.tick(now)) schedule();
      });
    };
    const submit = (state: PadState) => {
      sender.submit(state);
      // Hidden pages get no animation frames; a release must still go out.
      if (document.hidden) sender.flush(performance.now());
      schedule();
    };
    const onVisibility = () => {
      if (document.hidden) submit(NEUTRAL_PAD);
    };
    document.addEventListener('visibilitychange', onVisibility);
    senderRef.current = {
      submit,
      resync: () => {
        sender.resync();
        schedule();
      },
    };
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (handle !== null) cancelAnimationFrame(handle);
      senderRef.current = null;
    };
  }, [enabled]);

  useEffect(() => {
    senderRef.current?.resync();
  }, [channelOpen]);

  return useCallback(
    (lx: number, ly: number, buttons: Record<string, boolean>, rx = 0, ry = 0) => {
      senderRef.current?.submit({
        lx,
        ly,
        rx,
        ry,
        buttons: buttonMask(BUTTON_NAMES.filter((name) => buttons[name])),
      });
    },
    []
  );
}
