"""MLX model loading and decoding for the local speech worker."""

def load_parakeet(path):
    import mlx.core as mx
    from parakeet_mlx import Beam, DecodingConfig, from_pretrained
    from parakeet_mlx.audio import get_logmel

    model = from_pretrained(path)
    decoding = DecodingConfig(decoding=Beam(beam_size=2))

    def recognize(samples):
        mel = get_logmel(mx.array(samples), model.preprocessor_config)
        return model.generate(mel, decoding_config=decoding)[0].text

    return recognize

def load_whisper(path, selected):
    import mlx.core as mx
    from mlx_whisper.transcribe import ModelHolder, transcribe

    language = selected if selected in ("ru", "en") else None
    ModelHolder.get_model(path, mx.float16)

    def recognize(samples, *, initial_prompt=None):
        return transcribe(
            samples, path_or_hf_repo=path, language=language, task="transcribe",
            temperature=0.0, condition_on_previous_text=False, initial_prompt=initial_prompt,
        )["text"]

    return recognize
