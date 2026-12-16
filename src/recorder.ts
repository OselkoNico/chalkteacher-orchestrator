import { encodeWav, WHISPER_SAMPLE_RATE } from './core/dictation';

/**
 * Graba el micro para el dictado con Whisper. Se graba con MediaRecorder (lo
 * que da el navegador) y al parar se convierte al WAV que quiere whisper.cpp:
 * 16 kHz y un solo canal. La grabación vive solo en memoria.
 */
export interface Recording {
  /** Para y devuelve el WAV. */
  stop(): Promise<Uint8Array>;
  /** Para y lo tira. */
  cancel(): void;
}

/**
 * Lo fuerte que suena el micro ahora mismo, de 0 a 1, para las barras que se
 * mueven al hablar. Se mide en la ventana y no se guarda nada.
 */
export type LevelListener = (level: number) => void;

export async function startRecording(onLevel?: LevelListener): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  const recorder = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  const stopMeter = onLevel ? meter(stream, onLevel) : () => undefined;
  const release = () => {
    stopMeter();
    stream.getTracks().forEach((track) => track.stop());
  };
  recorder.start();

  return {
    stop: () =>
      new Promise<Uint8Array>((resolve, reject) => {
        recorder.onstop = () => {
          release();
          toWav(new Blob(chunks, { type: recorder.mimeType })).then(resolve, reject);
        };
        recorder.stop();
      }),
    cancel: () => {
      recorder.onstop = null;
      if (recorder.state !== 'inactive') recorder.stop();
      release();
    },
  };
}

async function toWav(blob: Blob): Promise<Uint8Array> {
  const context = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await context.decodeAudioData(await blob.arrayBuffer());
  } finally {
    void context.close();
  }
  // Un contexto de 1 canal a 16 kHz mezcla y remuestrea solo.
  const frames = Math.max(1, Math.ceil(decoded.duration * WHISPER_SAMPLE_RATE));
  const offline = new OfflineAudioContext(1, frames, WHISPER_SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  return encodeWav(rendered.getChannelData(0));
}

/** Mide el volumen (RMS) del micro en cada fotograma y lo pasa a `onLevel`. */
function meter(stream: MediaStream, onLevel: LevelListener): () => void {
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  let frame = 0;
  const tick = () => {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    // La voz normal ronda 0,02-0,1 de RMS: se escala para que llene las barras.
    onLevel(Math.min(1, Math.sqrt(sum / samples.length) * 8));
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(frame);
    void context.close();
  };
}
