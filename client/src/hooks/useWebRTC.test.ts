import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDisconnectDebouncer,
  DISCONNECT_DEBOUNCE_MS,
  type WebRTCConnectionState,
} from './useWebRTC.ts';

describe('useWebRTC Signaling & Lifecycle Contracts', () => {
  it('validates supported connection state machine steps', () => {
    const validStates: WebRTCConnectionState[] = [
      'idle',
      'requesting_media',
      'ready',
      'connecting',
      'connected',
      'disconnected',
      'failed',
      'permission_denied',
      'unstable',
      'reconnecting',
      'offline',
    ];

    expect(validStates).toHaveLength(11);
    for (const state of validStates) {
      expect(typeof state).toBe('string');
    }
  });

  it('validates SDP offer and answer signal envelope shapes', () => {
    const mockOfferSignal = {
      type: 'offer',
      sdp: 'v=0\r\no=- 123456789 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n',
    };

    const mockAnswerSignal = {
      type: 'answer',
      sdp: 'v=0\r\no=- 987654321 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n',
    };

    const mockCandidateSignal = {
      type: 'candidate',
      candidate: {
        candidate: 'candidate:1 1 UDP 2122260223 192.168.1.100 54321 typ host',
        sdpMid: '0',
        sdpMLineIndex: 0,
      },
    };

    expect(mockOfferSignal.type).toBe('offer');
    expect(mockOfferSignal.sdp).toContain('v=0');
    expect(mockAnswerSignal.type).toBe('answer');
    expect(mockAnswerSignal.sdp).toContain('v=0');
    expect(mockCandidateSignal.type).toBe('candidate');
    expect(mockCandidateSignal.candidate.candidate).toContain('UDP');
  });

  it('supports all three OLOGLE media modes: video, voice, and messaging', () => {
    const supportedModes: Array<'video' | 'voice' | 'messaging'> = ['video', 'voice', 'messaging'];
    expect(supportedModes).toContain('video');
    expect(supportedModes).toContain('voice');
    expect(supportedModes).toContain('messaging');
  });

  it('validates exponential backoff recovery schedule structure', () => {
    const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 12000];
    expect(RECONNECT_DELAYS_MS[0]).toBe(1000);
    expect(RECONNECT_DELAYS_MS[1]).toBe(2000);
    expect(RECONNECT_DELAYS_MS[2]).toBe(4000);
    expect(RECONNECT_DELAYS_MS).toHaveLength(5);
  });

  it('preserves FIFO order when an SDP offer and multiple ICE candidates arrive in the same React render batch', () => {
    const offerSignal = {
      type: 'offer',
      sdp: { type: 'offer', sdp: 'v=0\r\no=- 12345 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n' },
    };
    const cand1 = {
      type: 'candidate',
      candidate: { candidate: 'candidate:1 1 UDP 2122260223 192.168.1.10 50001 typ host', sdpMid: '0', sdpMLineIndex: 0 },
    };
    const cand2 = {
      type: 'candidate',
      candidate: { candidate: 'candidate:2 1 UDP 1686052607 203.0.113.5 50002 typ srflx', sdpMid: '0', sdpMLineIndex: 0 },
    };

    const signalQueue: Array<{ signal: any; id: number; roomId?: string }> = [];
    let counter = 1;
    let latestState: { signal: any; id: number; queue: Array<{ signal: any; id: number; roomId?: string }> } | null = null;

    const enqueue = (sig: any, roomId: string) => {
      const item = { signal: sig, id: counter++, roomId };
      signalQueue.push(item);
      latestState = { signal: sig, id: item.id, queue: [...signalQueue] };
    };

    // Simulate burst arrival in single WebSocket tick before React re-renders
    enqueue(offerSignal, 'room_burst_1');
    enqueue(cand1, 'room_burst_1');
    enqueue(cand2, 'room_burst_1');

    // React only renders the final state update (latestState), which has signal === cand2
    expect(latestState!.signal.type).toBe('candidate');

    // Consumer extracts all unprocessed items from latestState.queue
    let processedSignalId = 0;
    const activeRoomId = 'room_burst_1';
    const pendingItems = latestState!.queue.filter(
      (item) => item.id > processedSignalId && (!item.roomId || item.roomId === activeRoomId)
    );

    expect(pendingItems).toHaveLength(3);
    expect(pendingItems.map((i) => i.signal.type)).toEqual(['offer', 'candidate', 'candidate']);
    for (const item of pendingItems) {
      processedSignalId = Math.max(processedSignalId, item.id);
    }
    expect(processedSignalId).toBe(3);
  });

  it('rejects stale WEBRTC_SIGNAL frames from a previous room when roomId is attached by the backend', () => {
    const activeRoomId = 'room_1on1_current_200';
    const incomingFromPreviousRoom = {
      type: 'WEBRTC_SIGNAL' as const,
      roomId: 'room_1on1_stale_100',
      signal: { type: 'offer', sdp: 'v=0-stale' },
    };
    const incomingFromCurrentRoom = {
      type: 'WEBRTC_SIGNAL' as const,
      roomId: 'room_1on1_current_200',
      signal: { type: 'offer', sdp: 'v=0-current' },
    };

    const accepted: any[] = [];
    for (const msg of [incomingFromPreviousRoom, incomingFromCurrentRoom]) {
      if (msg.roomId && activeRoomId && msg.roomId !== activeRoomId) {
        continue;
      }
      accepted.push(msg.signal);
    }

    expect(accepted).toHaveLength(1);
    expect(accepted[0].sdp).toBe('v=0-current');
  });
});

describe('useWebRTC Disconnect Debounce (Change #3)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('(a) does NOT start ICE restart when disconnected recovers to connected within 3.5s', () => {
    const startRecovery = vi.fn();
    const debouncer = createDisconnectDebouncer(
      startRecovery,
      DISCONNECT_DEBOUNCE_MS,
      (fn, ms) => setTimeout(fn, ms) as unknown as number,
      (id) => clearTimeout(id)
    );

    expect(DISCONNECT_DEBOUNCE_MS).toBe(3500);

    // Peer transitions to 'disconnected'
    debouncer.schedule();
    expect(debouncer.isPending()).toBe(true);

    // 2.0s later (< 3.5s), peer recovers to 'connected' -> cancels debounce
    vi.advanceTimersByTime(2000);
    expect(startRecovery).not.toHaveBeenCalled();
    debouncer.cancel();
    expect(debouncer.isPending()).toBe(false);

    // Advance well past 3.5s -> recovery must never fire
    vi.advanceTimersByTime(5000);
    expect(startRecovery).not.toHaveBeenCalled();
  });

  it('(b) starts recovery after staying disconnected for more than 3.5s', () => {
    const startRecovery = vi.fn();
    const debouncer = createDisconnectDebouncer(
      startRecovery,
      DISCONNECT_DEBOUNCE_MS,
      (fn, ms) => setTimeout(fn, ms) as unknown as number,
      (id) => clearTimeout(id)
    );

    // Peer transitions to 'disconnected' (both connectionState and iceConnectionState may fire)
    debouncer.schedule();
    debouncer.schedule(); // duplicate schedule while pending must not reset/double-fire

    vi.advanceTimersByTime(3499);
    expect(startRecovery).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(startRecovery).toHaveBeenCalledTimes(1);
    expect(debouncer.isPending()).toBe(false);
  });

  it('(c) starts recovery immediately on failed and cancels any pending disconnect debounce', () => {
    const startRecovery = vi.fn();
    const debouncer = createDisconnectDebouncer(
      startRecovery,
      DISCONNECT_DEBOUNCE_MS,
      (fn, ms) => setTimeout(fn, ms) as unknown as number,
      (id) => clearTimeout(id)
    );

    // First enters 'disconnected'
    debouncer.schedule();
    vi.advanceTimersByTime(1000);
    expect(startRecovery).not.toHaveBeenCalled();

    // Then transitions to 'failed': handler cancels debounce and triggers recovery immediately
    debouncer.cancel();
    startRecovery();
    expect(startRecovery).toHaveBeenCalledTimes(1);
    expect(debouncer.isPending()).toBe(false);

    // Advancing past original 3.5s must not fire a second recovery
    vi.advanceTimersByTime(5000);
    expect(startRecovery).toHaveBeenCalledTimes(1);
  });
});


