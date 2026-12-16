"""Decode the native audio helper's mono PCM WAV for the MLX engines."""

import wave

import numpy as np


def read_speech_wav(path):
    with wave.open(path, "rb") as wav:
        if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) != (1, 2, 16000):
            raise ValueError("Use a mono WAV recording with 16-bit PCM audio at 16 kHz.")
        pcm = wav.readframes(wav.getnframes())
    return np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0
