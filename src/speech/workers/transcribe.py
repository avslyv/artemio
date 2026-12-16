"""Line-oriented adapter between the desktop app and a resident MLX recognizer."""

import json
import sys
from contextlib import redirect_stdout
from os import environ
from time import monotonic

from mlx_recognizers import load_parakeet, load_whisper

PARAKEET = "mlx-community/parakeet-tdt-0.6b-v3"
WHISPER = "mlx-community/whisper-large-v3-turbo"


def emit(kind, **fields):
    record = {"type": kind, **fields}
    print(json.dumps(record, ensure_ascii=False), flush=True)


def open_engine(whisper):
    path = environ.get("ARTEMIO_SPEECH_MODEL_PATH")
    if whisper:
        return load_whisper(path or WHISPER, environ.get("ARTEMIO_WHISPER_LANGUAGE", "auto"))
    return load_parakeet(path or environ.get("ARTEMIO_PARAKEET_MODEL_PATH") or PARAKEET)


def process(line, read, recognize, clear):
    identifier = None
    try:
        job = json.loads(line)
        if not isinstance(job, dict):
            raise ValueError("Expected a JSON transcription request")
        identifier = job.get("id")
        start = monotonic()
        audio = read(job["path"])
        with redirect_stdout(sys.stderr):
            hint = job.get("hint") if environ.get("ARTEMIO_SPEECH_ENGINE") == "whisper" else None
            options = {"initial_prompt": hint} if hint else {}
            words = recognize(audio, **options).strip()
        emit(
            "transcript",
            id=job["id"],
            source=job.get("source", "Computer"),
            text=words,
            seconds=round(monotonic() - start, 3),
        )
        clear()
    except Exception as exc:
        emit("error", id=identifier, message=str(exc))


def main():
    whisper = environ.get("ARTEMIO_SPEECH_ENGINE") == "whisper"
    name = "Whisper" if whisper else "Parakeet"
    emit("status", message=f"Loading {name} locally…")
    with redirect_stdout(sys.stderr):
        from mlx.core import clear_cache
        from speech_wav import read_speech_wav

        recognize = open_engine(whisper)
    emit("ready", model=WHISPER if whisper else PARAKEET)
    for line in sys.stdin:
        process(line, read_speech_wav, recognize, clear_cache)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        emit("fatal", message=str(exc))
        sys.exit(1)
