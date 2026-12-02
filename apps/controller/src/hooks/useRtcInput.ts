import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { RtcIceCandidateInit } from '../../../../shared/events/index.js';
import { RtcInputLink } from '../utils/RtcInputLink.js';
import type { ControllerSocket } from './useControllerSocket.js';

interface RtcInputOptions {
  socketRef: MutableRefObject<ControllerSocket | null>;
  socketConnected: boolean;
  playerId: string | undefined;
  activeRoomCode: string | null;
}

/** WebRTC input channel for the joined player, plus its keepalive RTT probe. */
export function useRtcInput({ socketRef, socketConnected, playerId, activeRoomCode }: RtcInputOptions) {
  const dcRef = useRef<RTCDataChannel | null>(null);
  const [rtcReady, setRtcReady] = useState(false);
  const [rtcRttMs, setRtcRttMs] = useState<number | null>(null);

  // Establish unordered, no-retransmit WebRTC DataChannel for low-latency input
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !socketConnected || !playerId || !activeRoomCode) {
      setRtcReady(false);
      return;
    }
    if (typeof RTCPeerConnection === 'undefined') {
      return;
    }

    const link = new RtcInputLink({
      createPeer: () => new RTCPeerConnection({ iceServers: [] }),
      sendOffer: (sdp) => {
        socket.emit('rtc:offer', { roomCode: activeRoomCode, sdp, type: 'offer' });
      },
      sendCandidate: (candidate) => {
        socket.emit('rtc:ice', { roomCode: activeRoomCode, candidate });
      },
      onChannel: (channel) => {
        dcRef.current = channel;
        setRtcReady(channel !== null);
        if (!channel) setRtcRttMs(null);
      },
      onMessage: (text) => {
        try {
          const msg = JSON.parse(text) as { t?: string; ts?: number };
          if (msg.t === 'k' && typeof msg.ts === 'number') {
            const rttMs = Math.max(0, Math.round(performance.now() - msg.ts));
            setRtcRttMs(rttMs);
            socket.emit('player:ping_report', {
              roomCode: activeRoomCode,
              rttMs: Math.min(5000, rttMs),
            });
          }
        } catch {
          // Ignore non-JSON datagrams
        }
      },
    });
    const handleAnswer = ({ sdp }: { sdp: string }) => void link.acceptAnswer(sdp);
    const handleRemoteIce = ({ candidate }: { candidate: RtcIceCandidateInit | null }) =>
      void link.acceptCandidate(candidate);
    socket.on('rtc:answer', handleAnswer);
    socket.on('rtc:ice', handleRemoteIce);
    link.start();

    return () => {
      socket.off('rtc:answer', handleAnswer);
      socket.off('rtc:ice', handleRemoteIce);
      link.stop();
    };
  }, [activeRoomCode, playerId, socketConnected]);

  const sendRtcPacket = useCallback((packet: unknown): boolean => {
    const dc = dcRef.current;
    if (!dc || dc.readyState !== 'open') return false;
    try {
      dc.send(JSON.stringify(packet));
      return true;
    } catch {
      return false;
    }
  }, []);

  // Mitigate mobile Wi-Fi power-save sleep & measure live UDP RTT (the host lobby shows it)
  useEffect(() => {
    if (!playerId || !rtcReady) return;
    const ping = () => {
      if (document.visibilityState === 'visible') {
        sendRtcPacket({ t: 'k', ts: performance.now() });
      }
    };
    ping();
    const handle = setInterval(ping, 1500);
    return () => clearInterval(handle);
  }, [playerId, rtcReady, sendRtcPacket]);

  return { dcRef, rtcReady, rtcRttMs, setRtcRttMs, sendRtcPacket };
}
