"""Local speech recognition for FinPilot voice commands, on faster-whisper.

Answers POST /v1/audio/transcriptions like the OpenAI API, so the FinPilot server only needs
FINPILOT_STT_URL=http://127.0.0.1:8000. Recordings never leave the computer.

    pip install -r scripts/whisper-requirements.txt
    python scripts/whisper-server.py

WHISPER_MODEL picks the model (small by default, ~500 MB, downloaded on the first start),
WHISPER_PORT the port (8000).
"""
import io
import json
import os
import time
import warnings
from email.parser import BytesParser
from email.policy import HTTP
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import av
import numpy as np

# ctranslate2 4.6, pinned on Windows, still imports the deprecated pkg_resources.
warnings.filterwarnings('ignore', message='pkg_resources is deprecated')
from faster_whisper import WhisperModel  # noqa: E402

MODEL = os.environ.get('WHISPER_MODEL', 'small')
PORT = int(os.environ.get('WHISPER_PORT', '8000'))
MAX_BYTES = 2 * 1024 * 1024

print(f'Загружаю модель {MODEL}. При первом запуске она скачивается, это несколько минут.', flush=True)
model = WhisperModel(MODEL, device='cpu', compute_type='int8')


def samples(audio):
    """16 kHz mono samples. faster-whisper's own decoder passes an argument newer PyAV versions no longer accept."""
    resampler = av.AudioResampler(format='s16', layout='mono', rate=16000)
    chunks = []
    with av.open(io.BytesIO(audio)) as container:
        for frame in container.decode(audio=0):
            chunks.extend(resampled.to_ndarray().reshape(-1) for resampled in resampler.resample(frame))
    chunks.extend(resampled.to_ndarray().reshape(-1) for resampled in resampler.resample(None))
    return np.concatenate(chunks).astype(np.float32) / 32768 if chunks else np.zeros(0, np.float32)


def audio_from(content_type, body):
    """The 'file' field of a multipart/form-data body."""
    message = BytesParser(policy=HTTP).parsebytes(f'Content-Type: {content_type}\r\n\r\n'.encode() + body)
    for part in message.iter_parts():
        if part.get_param('name', header='content-disposition') == 'file':
            return part.get_payload(decode=True)
    return None


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, payload):
        data = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.reply(200, {'status': 'ok', 'model': MODEL}) if self.path == '/health' else self.reply(404, {'error': 'not found'})

    def do_POST(self):
        if self.path != '/v1/audio/transcriptions':
            return self.reply(404, {'error': 'not found'})
        length = int(self.headers.get('Content-Length') or 0)
        if not length or length > MAX_BYTES:
            return self.reply(413, {'error': 'recording is empty or too large'})
        audio = audio_from(self.headers.get('Content-Type', ''), self.rfile.read(length))
        if not audio:
            return self.reply(400, {'error': 'no file field'})
        started = time.monotonic()
        try:
            # Commands are a few seconds long, so the silence filter is not needed; on Windows its onnxruntime crashes next to ctranslate2.
            segments, _ = model.transcribe(samples(audio), language='ru', beam_size=1)
            text = ' '.join(segment.text.strip() for segment in segments).strip()
        except Exception as error:  # A broken recording is the client's problem, not a reason to stop the server.
            return self.reply(400, {'error': f'could not decode the recording: {error}'})
        print(f'Распознано за {time.monotonic() - started:.1f} с: {text}', flush=True)
        self.reply(200, {'text': text})

    def log_message(self, *args):
        pass


print(f'Распознавание речи: http://127.0.0.1:{PORT}', flush=True)
ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
