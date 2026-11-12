// VoxBabel — Microphone Capture & Audio Ingestion Client
// Uses Web Audio silence/pause detection so complete spoken phrases are streamed
// without chopping mid-word, while keeping silent gaps off the network.

import { createAudioSocket } from '../api/ws-client';

const MIN_SPEECH_RMS = 0.018;
const NOISE_MULTIPLIER = 2.2;
const PAUSE_FLUSH_MS = 450;
const MAX_UTTERANCE_MS = 3500;
const SILENT_ROLLOVER_MS = 2000;

export class AudioStreamingClient {
  constructor({ roomCode, peerId, speakerName, onTranscriptReceived }) {
    this.roomCode = roomCode;
    this.peerId = peerId;
    this.speakerName = speakerName;
    this.onTranscriptReceived = onTranscriptReceived;
    this.audioSocket = null;
    this.mediaRecorder = null;
    this.intervalId = null;
    this.audioCtx = null;
    this.isRecording = false;
    this.isMuted = false;
    this.stream = null;
    this._shouldSendNextChunk = false;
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
        // Do not transmit silent rollovers, muted audio, or disabled mic tracks
        if (!this._shouldSendNextChunk) return;
        this._shouldSendNextChunk = false;

        if (this.isMuted) return;
        const tracks = this.stream?.getAudioTracks();
        if (tracks && tracks.length > 0 && !tracks[0].enabled) return;

        if (event.data && event.data.size > 100 && this.audioSocket) {
          const arrayBuffer = await event.data.arrayBuffer();
          this.audioSocket.sendAudio(arrayBuffer);
        }
      };

      // Set up Web Audio AnalyserNode to detect natural pauses instead of chopping mid-word
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioCtx();
      const source = this.audioCtx.createMediaStreamSource(audioStream);
      const analyser = this.audioCtx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const timeData = new Float32Array(analyser.fftSize);

      let hasSpeech = false;
      let lastSpeechTime = Date.now();
      let chunkStartTime = Date.now();
      let noiseFloor = 0.008;

      this.mediaRecorder.start();
      this.intervalId = setInterval(() => {
        if (!this.mediaRecorder || this.mediaRecorder.state !== 'recording') return;

        const now = Date.now();
        const tracks = this.stream?.getAudioTracks();
        const trackEnabled = !tracks || tracks.length === 0 || tracks[0].enabled;

        if (this.isMuted || !trackEnabled) {
          hasSpeech = false;
          if (now - chunkStartTime >= SILENT_ROLLOVER_MS) {
            this._shouldSendNextChunk = false;
            chunkStartTime = now;
            this.mediaRecorder.stop();
            this.mediaRecorder.start();
          }
          return;
        }

        analyser.getFloatTimeDomainData(timeData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          sumSq += timeData[i] * timeData[i];
        }
        const rms = Math.sqrt(sumSq / timeData.length);

        const dynamicThreshold = Math.max(MIN_SPEECH_RMS, noiseFloor * NOISE_MULTIPLIER);
        if (rms >= dynamicThreshold) {
          hasSpeech = true;
          lastSpeechTime = now;
        } else if (!hasSpeech) {
          // Adapt noise floor slowly during background noise / silence
          noiseFloor = noiseFloor * 0.9 + rms * 0.1;
        }

        // Flush complete spoken utterance on a brief pause, or cap at MAX_UTTERANCE_MS
        if (hasSpeech && (now - lastSpeechTime >= PAUSE_FLUSH_MS || now - chunkStartTime >= MAX_UTTERANCE_MS)) {
          this._shouldSendNextChunk = true;
          hasSpeech = false;
          chunkStartTime = now;
          this.mediaRecorder.stop();
          this.mediaRecorder.start();
        } else if (!hasSpeech && now - chunkStartTime >= SILENT_ROLLOVER_MS) {
          // Discard silent buffer cleanly so the next spoken word starts fresh
          this._shouldSendNextChunk = false;
          chunkStartTime = now;
          this.mediaRecorder.stop();
          this.mediaRecorder.start();
        }
      }, 100);

      this.isRecording = true;
    } catch (err) {
      console.warn('Could not start MediaRecorder for audio streaming:', err);
    }
  }

  stop() {
    this.isRecording = false;
    this._shouldSendNextChunk = false;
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
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.audioSocket?.close();
  }
}
