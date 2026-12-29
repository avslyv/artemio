//! Artёmio speech worker backed by tinyasr.
//!
//! Speaks the same JSON-lines protocol as `src/speech/workers/transcribe-onnx.cjs`:
//! stdin  `{"id":1,"path":"/tmp/x.wav"|"wav":"<base64>","source":"Me"}` (16 kHz mono 16-bit PCM WAV)
//! stdout `{"type":"ready",...}` then per request
//!        `{"type":"transcript","id":1,"source":"Me","text":"...","words":[{"text":..,"start":..,"end":..}],"seconds":0.42}`
//!        or `{"type":"error","id":1,"message":"..."}`, `{"type":"fatal","message":"..."}` on startup failure.
//!
//! Language: per segment, tinylid picks one of the model's languages when `tinylid.bin` sits next to
//! the `.tzf` model; otherwise `ARTEMIO_TINYASR_LANGUAGE` (default `ru`).
//! Model dir (argv[1]) must contain one `*.tzf`, `silero_vad.onnx` and optionally `tinylid.bin`.

use std::env;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::time::Instant;

use tinyasr::{Models, Transcription, Word};

fn emit(value: &str) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{value}");
    let _ = out.flush();
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

/// Find `"key"` then `:` and parse the following JSON value.
enum JsonVal {
    Str(String),
    Num(f64),
}

fn json_value(line: &str, key: &str) -> Option<JsonVal> {
    let needle = format!("\"{key}\"");
    let mut start = 0usize;
    while let Some(pos) = line[start..].find(&needle) {
        let idx = start + pos + needle.len();
        let rest = line[idx..].trim_start();
        if !rest.starts_with(':') {
            start = idx;
            continue;
        }
        let rest = rest[1..].trim_start();
        if let Some(rest) = rest.strip_prefix('"') {
            // Parse a JSON string, honouring escapes.
            let mut out = String::new();
            let mut chars = rest.char_indices();
            while let Some((i, c)) = chars.next() {
                match c {
                    '"' => return Some(JsonVal::Str(out)),
                    '\\' => match chars.next() {
                        Some((_, 'n')) => out.push('\n'),
                        Some((_, 'r')) => out.push('\r'),
                        Some((_, 't')) => out.push('\t'),
                        Some((_, 'b')) => out.push('\u{0008}'),
                        Some((_, 'f')) => out.push('\u{000c}'),
                        Some((_, '/')) => out.push('/'),
                        Some((_, '\\')) => out.push('\\'),
                        Some((_, '"')) => out.push('"'),
                        Some((_, 'u')) => {
                            let hex: String = chars.by_ref().take(4).map(|(_, ch)| ch).collect();
                            if let Ok(code) = u32::from_str_radix(&hex, 16) {
                                if let Some(ch) = char::from_u32(code) {
                                    out.push(ch);
                                }
                            }
                            let _ = i;
                        }
                        _ => return None,
                    },
                    c => out.push(c),
                }
            }
            return None;
        }
        let num: String = rest
            .chars()
            .take_while(|c| c.is_ascii_digit() || matches!(c, '-' | '+' | '.' | 'e' | 'E'))
            .collect();
        if !num.is_empty() {
            return num.parse::<f64>().ok().map(JsonVal::Num);
        }
        return None;
    }
    None
}

impl JsonVal {
    fn as_string(self) -> Option<String> {
        match self {
            JsonVal::Str(s) => Some(s),
            _ => None,
        }
    }
    fn as_int(self) -> Option<i64> {
        match self {
            JsonVal::Num(n) if n.fract() == 0.0 => Some(n as i64),
            _ => None,
        }
    }
}

fn json_string(line: &str, key: &str) -> Option<String> {
    json_value(line, key).and_then(JsonVal::as_string)
}

fn json_int(line: &str, key: &str) -> Option<i64> {
    json_value(line, key).and_then(JsonVal::as_int)
}

fn base64_decode(input: &str) -> Result<Vec<u8>, String> {
    let mut vals = Vec::with_capacity(input.len());
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' => vals.push(b - b'A'),
            b'a'..=b'z' => vals.push(b - b'a' + 26),
            b'0'..=b'9' => vals.push(b - b'0' + 52),
            b'+' => vals.push(62),
            b'/' => vals.push(63),
            b'=' => break,
            b' ' | b'\n' | b'\r' | b'\t' => {}
            _ => return Err("invalid base64 in wav field".into()),
        }
    }
    let mut out = Vec::with_capacity(vals.len() * 3 / 4);
    for chunk in vals.chunks(4) {
        if chunk.len() < 2 {
            break;
        }
        let n = ((chunk[0] as u32) << 18) | ((chunk.get(1).copied().unwrap_or(0) as u32) << 12)
            | ((chunk.get(2).copied().unwrap_or(0) as u32) << 6) | chunk.get(3).copied().unwrap_or(0) as u32;
        out.push((n >> 16) as u8);
        if chunk.len() > 2 {
            out.push((n >> 8) as u8);
        }
        if chunk.len() > 3 {
            out.push(n as u8);
        }
    }
    Ok(out)
}

fn decode_wav(bytes: &[u8]) -> Result<Vec<f32>, String> {
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("Use a mono WAV recording with 16-bit PCM audio at 16 kHz.".into());
    }
    let mut pos = 12usize;
    let (mut channels, mut rate, mut bits, mut fmt_ok) = (0u16, 0u32, 0u16, false);
    let mut data: Option<&[u8]> = None;
    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let size = u32::from_le_bytes(bytes[pos + 4..pos + 8].try_into().unwrap()) as usize;
        let start = pos + 8;
        let end = (start + size).min(bytes.len());
        if id == b"fmt " && end - start >= 16 {
            let audio_format = u16::from_le_bytes(bytes[start..start + 2].try_into().unwrap());
            channels = u16::from_le_bytes(bytes[start + 2..start + 4].try_into().unwrap());
            rate = u32::from_le_bytes(bytes[start + 4..start + 8].try_into().unwrap());
            bits = u16::from_le_bytes(bytes[start + 14..start + 16].try_into().unwrap());
            fmt_ok = audio_format == 1;
        } else if id == b"data" {
            data = Some(&bytes[start..end]);
        }
        pos = start + size + (size & 1);
    }
    if !fmt_ok || channels != 1 || rate != 16_000 || bits != 16 {
        return Err("Use a mono WAV recording with 16-bit PCM audio at 16 kHz.".into());
    }
    let data = data.ok_or("WAV has no data chunk")?;
    Ok(data
        .chunks_exact(2)
        .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
        .collect())
}

fn find_model(dir: &Path) -> Result<(PathBuf, PathBuf), String> {
    let mut tzf: Option<PathBuf> = None;
    for entry in fs::read_dir(dir).map_err(|e| format!("cannot read model dir {}: {e}", dir.display()))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) == Some("tzf") {
            tzf = Some(path);
            break;
        }
    }
    let tzf = tzf.ok_or_else(|| format!("no .tzf model in {}", dir.display()))?;
    let vad = dir.join("silero_vad.onnx");
    if !vad.is_file() {
        return Err(format!("missing silero_vad.onnx in {}", dir.display()));
    }
    Ok((tzf, vad))
}

fn main() {
    // Artёmio passes the prepared model dir as ARTEMIO_SPEECH_MODEL_PATH (see
    // src/speech/recognizer-worker.cjs); a positional argument works for manual runs.
    let dir = env::var("ARTEMIO_SPEECH_MODEL_PATH")
        .ok()
        .filter(|d| !d.is_empty())
        .map(PathBuf::from)
        .or_else(|| env::args().nth(1).map(PathBuf::from));
    let dir = match dir {
        Some(d) => d,
        None => {
            emit(r#"{"type":"fatal","message":"Missing tinyasr model directory."}"#);
            std::process::exit(1);
        }
    };
    let fallback_lang = env::var("ARTEMIO_TINYASR_LANGUAGE").unwrap_or_else(|_| "ru".into());
    let threads = env::var("ARTEMIO_TINYASR_THREADS")
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
        .filter(|n| *n > 0)
        .unwrap_or_else(|| std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).min(4));
    if let Err(message) = run(&dir, &fallback_lang, threads) {
        emit(&format!(
            "{{\"type\":\"fatal\",\"message\":\"{}\"}}",
            json_escape(&message)
        ));
        std::process::exit(1);
    }
}

fn run(dir: &Path, fallback_lang: &str, threads: usize) -> Result<(), String> {
    let (tzf, vad) = find_model(dir)?;
    emit(&format!(
        "{{\"type\":\"status\",\"message\":\"Loading tinyasr ({}) locally…\"}}",
        json_escape(tzf.file_stem().and_then(|s| s.to_str()).unwrap_or("tinyasr"))
    ));
    let mut models = Models::load_file(&tzf, &vad).map_err(|e| format!("tinyasr model load failed: {e}"))?;
    if threads > 1 {
        models.set_threads(threads);
    }
    let langs = models.langs();
    if langs.is_empty() {
        return Err("tinyasr model names no languages".into());
    }
    // Optional spoken-language identification, per segment. Detection still
    // works without the VAD (it hears raw audio), so a failed set_vad must
    // not discard an otherwise usable model.
    let mut lid = fs::read(dir.join("tinylid.bin"))
        .ok()
        .and_then(|bytes| tinyasr::lid::Model::from_bytes(&bytes).ok());
    if let Some(model) = lid.as_mut() {
        if let Ok(vad_bytes) = fs::read(&vad) {
            let _ = model.set_vad(&vad_bytes);
        }
        if threads > 1 {
            model.set_threads(threads);
        }
    }
    if lid.is_none() {
        emit(&format!(
            "{{\"type\":\"status\",\"message\":\"tinyasr: tinylid.bin unavailable, using fixed language {fallback_lang}\"}}"
        ));
    }
    let langs_json = langs
        .iter()
        .map(|l| format!("\"{}\"", json_escape(l)))
        .collect::<Vec<_>>()
        .join(",");
    emit(&format!(
        "{{\"type\":\"ready\",\"model\":\"tinyasr/{}\",\"langs\":[{langs_json}]}}",
        json_escape(tzf.file_stem().and_then(|s| s.to_str()).unwrap_or("tinyasr"))
    ));

    let stdin = BufReader::new(std::io::stdin());
    for line in stdin.lines() {
        let line = match line {
            Ok(l) if !l.trim().is_empty() => l,
            Ok(_) => continue,
            Err(_) => break,
        };
        let id = json_int(&line, "id");
        let source = json_string(&line, "source").unwrap_or_else(|| "Computer".into());
        let started = Instant::now();
        let result = (|| -> Result<(String, Vec<Word>), String> {
            let bytes = if let Some(path) = json_string(&line, "path") {
                fs::read(&path).map_err(|e| format!("cannot read {path}: {e}"))?
            } else if let Some(wav) = json_string(&line, "wav") {
                base64_decode(&wav)?
            } else {
                return Err("request has neither path nor wav".into());
            };
            let samples = decode_wav(&bytes)?;
            if samples.is_empty() {
                return Err("empty audio".into());
            }
            let lang = lid
                .as_ref()
                .and_then(|model| model.detect(&samples, &langs))
                .map(|(lang, _p)| lang)
                .unwrap_or_else(|| fallback_lang.to_string());
            let mut transcription = Transcription::new(&models, &lang, tinyasr::DEFAULT_BEAM)
                .map_err(|e| format!("tinyasr language {lang}: {e}"))?;
            transcription.push(&samples);
            transcription.finish();
            let mut words: Vec<Word> = Vec::new();
            for piece in &mut transcription {
                for word in piece {
                    if word.join {
                        if let Some(last) = words.last_mut() {
                            last.text.push_str(&word.text);
                            last.end = word.end;
                            continue;
                        }
                    }
                    words.push(word);
                }
            }
            let text = words
                .iter()
                .map(|w| w.text.as_str())
                .collect::<Vec<_>>()
                .join(" ");
            Ok((text, words))
        })();
        match result {
            Ok((text, words)) => {
                let words_json = words
                    .iter()
                    .map(|w| {
                        format!(
                            "{{\"text\":\"{}\",\"start\":{},\"end\":{}}}",
                            json_escape(&w.text),
                            w.start,
                            w.end
                        )
                    })
                    .collect::<Vec<_>>()
                    .join(",");
                emit(&format!(
                    "{{\"type\":\"transcript\",\"id\":{},\"source\":\"{}\",\"text\":\"{}\",\"words\":[{}],\"seconds\":{}}}",
                    id.unwrap_or(0),
                    json_escape(&source),
                    json_escape(&text),
                    words_json,
                    (started.elapsed().as_secs_f64() * 1000.0).round() / 1000.0
                ));
            }
            Err(message) => {
                if let Some(id) = id {
                    emit(&format!(
                        "{{\"type\":\"error\",\"id\":{id},\"message\":\"{}\"}}",
                        json_escape(&message)
                    ));
                } else {
                    eprintln!("tinyasr-worker: {message}");
                }
            }
        }
    }
    Ok(())
}
