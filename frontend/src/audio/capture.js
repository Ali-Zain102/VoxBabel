// VoxBabel — Microphone Capture & Audio Ingestion Client
// Slices microphone audio every 1.5 seconds and streams chunks to backend WebSocket.

import { createAudioSocket } from '../api/ws-client';

export class AudioStreamingClient {
  constructor({ roomCode, peerId, speakerName, onTranscriptReceived }) {
    this.roomCode = roomCode;
    this.peerId = peerId;
    this.speakerName = speakerName;
    this.onTranscriptReceived = onTranscriptReceived;
    this.audioSocket = null;
    this.mediaRecorder = null;
    this.intervalId = null;
    this.isRecording = false;
    this.isMuted = false;
    this.stream = null;
  }

  setMuted(muted) {
    this.isMuted = !!muted;
  }

  async start(stream) {
    if (this.isRecording) return;
    this.stream = stream;

    // Connect WebSocket
    this.audioSocket = createAudioSocket({
      roomCode: this.roomCode,
      peerId: this.peerId,
      speakerName: this.speakerName,
      onMessage: (msg) => {
        if (msg.type === 'audio_processed') {
          this.onTranscriptReceived?.(msg);
        }
      },
    });

    try {
      // Pick audio tracks from current local media stream
      const audioTracks = stream.getAudioTracks();
      if (!audioTracks || audioTracks.length === 0) {
        return;
      }

      const audioStream = new MediaStream(audioTracks);

      // Prefer supported audio mime types
      let mimeType = 'audio/webm;codecs=opus';
      if (!MediaRecorder.isTypeSupported(mimeType)) {
        mimeType = 'audio/webm';
      }

      const options = MediaRecorder.isTypeSupported(mimeType) ? { mimeType } : undefined;
      this.mediaRecorder = new MediaRecorder(audioStream, options);

      this.mediaRecorder.ondataavailable = async (event) => {
        // Do not transmit audio chunks when muted or microphone track is disabled
        if (this.isMuted) return;
        const tracks = this.stream?.getAudioTracks();
        if (tracks && tracks.length > 0 && !tracks[0].enabled) return;

        if (event.data && event.data.size > 100 && this.audioSocket) {
          const arrayBuffer = await event.data.arrayBuffer();
          this.audioSocket.sendAudio(arrayBuffer);
        }
      };

      // Produce standalone header-complete WebM chunks every 2500ms
      this.mediaRecorder.start();
      this.intervalId = setInterval(() => {
        if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
          this.mediaRecorder.stop();
          this.mediaRecorder.start();
        }
      }, 2500);

      this.isRecording = true;
    } catch (err) {
      console.warn('Could not start MediaRecorder for audio streaming:', err);
    }
  }

  stop() {
    this.isRecording = false;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.stop();
      } catch {
        // Ignore
      }
    }
    this.audioSocket?.close();
  }
}
