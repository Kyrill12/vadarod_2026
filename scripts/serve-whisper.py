"""Serve a downloaded faster-whisper model to FinPilot on the loopback interface."""

import argparse
import json
from email import policy
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import BytesIO
from pathlib import Path

from faster_whisper import WhisperModel


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True, help="Local CTranslate2 model directory")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--compute-type", default="int8")
    args = parser.parse_args()
    if not (args.model / "model.bin").is_file():
        parser.error("--model must point to a local faster-whisper model containing model.bin")
    model = WhisperModel(str(args.model.resolve()), device=args.device,
                         compute_type=args.compute_type, local_files_only=True)

    class Transcriptions(BaseHTTPRequestHandler):
        def send_json(self, status, result):
            payload = json.dumps(result, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def do_GET(self):
            if self.path == "/health":
                return self.send_json(200, {"ok": True})
            return self.send_json(404, {"error": "Unknown endpoint"})

        def do_POST(self):
            if self.path != "/v1/audio/transcriptions":
                return self.send_json(404, {"error": "Unknown endpoint"})
            content_type = self.headers.get("Content-Type", "")
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                return self.send_json(400, {"error": "Invalid content length"})
            if not 0 < length <= 2 * 1024 * 1024:
                return self.send_json(413, {"error": "Invalid upload size"})
            if not content_type.lower().startswith("multipart/form-data;"):
                return self.send_json(415, {"error": "Expected a multipart upload"})
            self.connection.settimeout(10)
            try:
                multipart = BytesParser(policy=policy.default).parsebytes(
                    b"Content-Type: " + content_type.encode("ascii") + b"\r\n\r\n" + self.rfile.read(length)
                )
                audio = next((part.get_payload(decode=True) for part in multipart.iter_parts()
                              if part.get_param("name", header="content-disposition") == "file"), None)
            except (TimeoutError, UnicodeError, ValueError):
                return self.send_json(400, {"error": "Invalid multipart upload"})
            if not audio:
                return self.send_json(400, {"error": "Missing audio file"})
            try:
                segments, _ = model.transcribe(BytesIO(audio), language="ru", vad_filter=True)
                text = " ".join(segment.text.strip() for segment in segments).strip()
            except Exception:
                return self.send_json(422, {"error": "Audio transcription failed"})
            self.send_json(200, {"text": text})

    with HTTPServer(("127.0.0.1", args.port), Transcriptions) as server:
        print(f"Whisper available at http://127.0.0.1:{args.port}/v1", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
