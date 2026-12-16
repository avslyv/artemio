using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using NAudio.CoreAudioApi;
using NAudio.Dsp;
using NAudio.Wave;

[assembly: SupportedOSPlatform("windows")]

static class Capture
{
    private static readonly JsonSerializerOptions JsonOptions = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    internal static readonly WaveFormat SpeechFormat = new(16000, 16, 1);

    internal static void Emit(object message) => Console.WriteLine(JsonSerializer.Serialize(message, JsonOptions));

    private static string Argument(string[] args, string name)
    {
        int index = Array.IndexOf(args, name);
        return index >= 0 && index + 1 < args.Length ? args[index + 1] : "";
    }

    public static async Task<int> Main(string[] args)
    {
        Console.InputEncoding = Console.OutputEncoding = new UTF8Encoding(false);
        try
        {
            if (args is ["--devices"])
            {
                using var enumerator = new MMDeviceEnumerator();
                var microphones = new List<object>();
                foreach (var device in enumerator.EnumerateAudioEndPoints(DataFlow.Capture, DeviceState.Active))
                    using (device) microphones.Add(new { id = device.ID, name = device.FriendlyName });
                Emit(new { microphones });
            }
            else if (args is ["--sources"])
            {
                using var self = Process.GetCurrentProcess();
                var applications = new List<(int pid, string name)>();
                foreach (var process in Process.GetProcesses())
                {
                    using (process)
                    try
                    {
                        if (process.SessionId == self.SessionId && process.MainWindowHandle != IntPtr.Zero
                            && !process.ProcessName.Equals("artemio", StringComparison.OrdinalIgnoreCase))
                            applications.Add((process.Id, process.MainWindowTitle));
                    }
                    catch (InvalidOperationException) { /* The process exited while being listed. */ }
                    catch (System.ComponentModel.Win32Exception) { /* Windows denied access to the process. */ }
                }
                Emit(new { applications = applications.OrderBy(app => app.name).Select(app => new { app.pid, app.name }) });
            }
            else if (args is ["--listen", var directory, ..])
                await Listen(directory, Argument(args, "--microphone"), Argument(args, "--pid"), args.Contains("--echo-reference"));
            else if (args is ["--meter", var source, ..] && source is ("Me" or "Computer"))
                await Meter(source, Argument(args, "--microphone"), Argument(args, "--pid"));
            else
                throw new ArgumentException("Expected --devices, --sources, --listen or --meter.");
            return 0;
        }
        catch (Exception error)
        {
            Emit(new { type = "error", message = error.Message });
            return 1;
        }
    }

    private static async Task Listen(string directory, string microphoneId, string audioPid, bool echoReference)
    {
        Directory.CreateDirectory(directory);
        using var enumerator = new MMDeviceEnumerator();
        using var input = FindMicrophone(enumerator, microphoneId);
        using var output = audioPid == "" ? enumerator.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia) : null;
        using var microphone = OpenDevice(input);
        using var playback = output != null ? OpenDevice(output, loopback: true) : await OpenProcessCapture(audioPid);
        using var me = new Segmenter("Me", directory, microphone.WaveFormat);
        using var computer = new Segmenter("Computer", directory, playback.WaveFormat, echoReference);
        double qpcEpoch = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / 1000d - Stopwatch.GetTimestamp() / (double)Stopwatch.Frequency;
        var ended = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        bool stopping = false;

        void Fail(string source, Exception error) =>
            ended.TrySetException(new InvalidOperationException($"{source} audio: {error.Message}"));

        Task Attach(WasapiRecorder recorder, Segmenter segmenter)
        {
            var stopped = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            recorder.DataAvailable += (buffer, flags, _, qpcPosition) =>
            {
                double? timestamp = qpcPosition == 0 || flags.HasFlag(AudioClientBufferFlags.TimestampError)
                    ? null : qpcEpoch + qpcPosition / 1e7;
                try { segmenter.Append(buffer, timestamp); }
                catch (Exception error) { Fail(segmenter.Source, error); }
            };
            recorder.RecordingStopped += (_, result) =>
            {
                if (!Volatile.Read(ref stopping)) Fail(segmenter.Source, result.Exception ?? new IOException("Capture stopped unexpectedly."));
                stopped.TrySetResult();
            };
            return stopped.Task;
        }

        var microphoneStopped = Attach(microphone, me);
        var playbackStopped = Attach(playback, computer);
        bool microphoneStarted = false, playbackStarted = false;
        using var silence = new Timer(_ =>
        {
            try { me.FlushIfIdle(); computer.FlushIfIdle(); }
            catch (Exception error) { Fail("WASAPI", error); }
        }, null, Timeout.Infinite, Timeout.Infinite);
        try
        {
            microphone.StartRecording();
            microphoneStarted = true;
            playback.StartRecording();
            playbackStarted = true;
            if (ended.Task.IsCompleted) await ended.Task;
            Emit(new { type = "started", backend = "wasapi" });
            silence.Change(150, 150);
            // A pipe read can block synchronously on Windows. Device failure must still terminate the helper.
            var inputCommand = Task.Run(Console.ReadLine);
            while (await Task.WhenAny(inputCommand, ended.Task) == inputCommand)
            {
                string? command = await inputCommand;
                if (command == null || command == "stop") break;
                if (command.StartsWith("flush:", StringComparison.Ordinal))
                {
                    me.Flush();
                    computer.Flush();
                    Emit(new { type = "flushed", id = command[6..] });
                }
                inputCommand = Task.Run(Console.ReadLine);
            }
            if (ended.Task.IsCompleted) await ended.Task;
        }
        finally
        {
            Volatile.Write(ref stopping, true);
            microphone.StopRecording();
            playback.StopRecording();
            await silence.DisposeAsync();
            if (microphoneStarted) await microphoneStopped;
            if (playbackStarted) await playbackStopped;
            me.Flush();
            computer.Flush();
        }
    }

    private static async Task Meter(string source, string microphoneId, string audioPid)
    {
        using var enumerator = new MMDeviceEnumerator();
        bool isMicrophone = source == "Me";
        using var device = isMicrophone ? FindMicrophone(enumerator, microphoneId)
            : audioPid == "" ? enumerator.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia) : null;
        using var recorder = device != null ? OpenDevice(device, loopback: !isMicrophone) : await OpenProcessCapture(audioPid);
        using var segmenter = new Segmenter(source, null, recorder.WaveFormat);
        var stopped = new TaskCompletionSource<Exception?>(TaskCreationOptions.RunContinuationsAsynchronously);
        var failed = new TaskCompletionSource<Exception>(TaskCreationOptions.RunContinuationsAsynchronously);
        recorder.DataAvailable += (buffer, _, _, _) =>
        {
            try { segmenter.Append(buffer, null); }
            catch (Exception error) { failed.TrySetResult(error); }
        };
        recorder.RecordingStopped += (_, result) => stopped.TrySetResult(result.Exception);
        recorder.StartRecording();
        try
        {
            Emit(new { type = "started", backend = "wasapi" });
            var completed = await Task.WhenAny(Task.Run(Console.ReadLine), stopped.Task, failed.Task);
            if (completed == failed.Task) throw await failed.Task;
            if (completed == stopped.Task) throw (await stopped.Task) ?? new IOException("Capture stopped unexpectedly.");
        }
        finally
        {
            recorder.StopRecording();
            await stopped.Task;
        }
    }

    private static WasapiRecorder OpenDevice(MMDevice device, bool loopback = false)
    {
        var builder = new WasapiRecorderBuilder().WithDevice(device);
        if (loopback) builder = builder.WithLoopbackCapture();
        return builder.WithFormat(SpeechFormat).WithBufferLength(40).Build();
    }

    private static MMDevice FindMicrophone(MMDeviceEnumerator enumerator, string id)
    {
        if (id == "") return enumerator.GetDefaultAudioEndpoint(DataFlow.Capture, Role.Console);
        foreach (var device in enumerator.EnumerateAudioEndPoints(DataFlow.Capture, DeviceState.Active))
        {
            if (device.ID == id) return device;
            device.Dispose();
        }
        var fallback = enumerator.GetDefaultAudioEndpoint(DataFlow.Capture, Role.Console);
        Emit(new { type = "status", message = $"Selected microphone disconnected; using {fallback.FriendlyName}." });
        return fallback;
    }

    private static Task<WasapiRecorder> OpenProcessCapture(string value)
    {
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 20348))
            throw new InvalidOperationException("Capture from one application requires Windows 11. Choose All applications.");
        if (!int.TryParse(value, out int pid) || pid <= 0) throw new ArgumentException("Invalid audio application.");
        using var target = Process.GetProcessById(pid);
        return new WasapiRecorderBuilder().WithProcessLoopback((uint)target.Id, ProcessLoopbackMode.IncludeTargetProcessTree)
            .WithFormat(new WaveFormat(44100, 16, 2)).WithBufferLength(40).BuildAsync();
    }
}

sealed class Segmenter(string source, string? directory, WaveFormat input, bool sendReference = false) : IDisposable
{
    private const int Rate = 16000;
    private const int AnalysisFrame = Rate / 50;
    private const int QuietMilliseconds = 900;
    private readonly bool microphone = source == "Me";
    private readonly int minimumSpeech = Rate * (source == "Me" ? 160 : 100) / 1000;
    private readonly object gate = new();
    private readonly MemoryStream audio = new(Rate * 2 * 8);
    private readonly short[] preRoll = new short[Rate / 4];
    private readonly WdlResampler? resampler = CreateResampler(input.SampleRate);
    private float[] converted = [];
    private short[] mono = [];
    private int preRollLength, voiced, silent;
    private double started;
    private double speechEndedAt;
    private long lastMeter = Stopwatch.GetTimestamp(), lastPacket = Stopwatch.GetTimestamp();
    private bool speaking;
    public string Source => source;

    private static WdlResampler? CreateResampler(int inputRate)
    {
        if (inputRate == Rate) return null;
        var result = new WdlResampler();
        result.SetMode(true, 2, false);
        result.SetRates(inputRate, Rate);
        result.SetFeedMode(true);
        return result;
    }

    private void SetSpeaking(bool active)
    {
        if (speaking == active) return;
        speaking = active;
        Capture.Emit(new { type = "speech", source, active });
    }

    private static double Rms(ReadOnlySpan<short> samples)
    {
        double squares = 0;
        foreach (short sample in samples) squares += (double)sample * sample;
        return Math.Sqrt(squares / samples.Length) / 32768;
    }

    public void Append(ReadOnlySpan<byte> bytes, double? timestamp)
    {
        lock (gate)
        {
            var samples = MemoryMarshal.Cast<byte, short>(bytes);
            if (resampler != null)
            {
                int frames = samples.Length / input.Channels;
                resampler.ResamplePrepare(frames, 1, out var buffer);
                for (int i = 0; i < frames; i++) buffer[i] = (samples[2 * i] + samples[2 * i + 1]) / 65536f;
                int capacity = (int)Math.Ceiling(frames * (double)Rate / input.SampleRate) + 32;
                if (converted.Length < capacity) { converted = new float[capacity]; mono = new short[capacity]; }
                int count = resampler.ResampleOut(converted, frames, converted.Length, 1);
                for (int i = 0; i < count; i++) mono[i] = (short)Math.Clamp(converted[i] * 32768, short.MinValue, short.MaxValue);
                samples = mono.AsSpan(0, count);
            }
            if (samples.IsEmpty) return;
            if (Stopwatch.GetElapsedTime(lastPacket).TotalMilliseconds >= QuietMilliseconds) preRollLength = 0;
            lastPacket = Stopwatch.GetTimestamp();
            double at = timestamp ?? DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / 1000d - samples.Length / (double)Rate;
            if (sendReference)
                Capture.Emit(new { type = "reference", at, pcm = Convert.ToBase64String(MemoryMarshal.AsBytes(samples)) });
            double rms = Rms(samples);
            if (Stopwatch.GetElapsedTime(lastMeter).TotalMilliseconds >= 150)
            {
                Capture.Emit(new { type = "level", source, value = Math.Min(1, rms * 8) });
                lastMeter = lastPacket;
            }
            if (directory == null) return;
            if (!microphone)
            {
                AppendFrame(samples, at, rms > 0.004);
                return;
            }
            for (int offset = 0; offset < samples.Length; offset += AnalysisFrame)
            {
                var frame = samples.Slice(offset, Math.Min(AnalysisFrame, samples.Length - offset));
                AppendFrame(frame, at + offset / (double)Rate, Rms(frame) > 0.004);
            }
        }
    }

    private void AppendFrame(ReadOnlySpan<short> samples, double at, bool speech)
    {
        const int silenceThreshold = Rate * QuietMilliseconds / 1000;
        silent = speech ? 0 : Math.Min(silenceThreshold, silent + samples.Length);
        if (speech && !microphone) SetSpeaking(true);
        if (audio.Length == 0)
        {
            if (!speech)
            {
                samples = samples[^Math.Min(samples.Length, preRoll.Length)..];
                int keep = Math.Min(preRollLength, preRoll.Length - samples.Length);
                preRoll.AsSpan(preRollLength - keep, keep).CopyTo(preRoll);
                samples.CopyTo(preRoll.AsSpan(keep));
                preRollLength = keep + samples.Length;
                if (silent >= silenceThreshold) SetSpeaking(false);
                return;
            }
            started = at - preRollLength / (double)Rate;
            audio.Write(MemoryMarshal.AsBytes(preRoll.AsSpan(0, preRollLength)));
            preRollLength = 0;
        }
        audio.Write(MemoryMarshal.AsBytes(samples));
        if (speech)
        {
            voiced += samples.Length;
            speechEndedAt = at + samples.Length / (double)Rate;
        }
        if (speech && voiced >= minimumSpeech) SetSpeaking(true);
        if (silent >= silenceThreshold || audio.Length >= Rate * 2 * 16 ||
            (audio.Length >= Rate * 2 * 8 && silent >= Rate / 5)) Flush();
        if (silent >= silenceThreshold) SetSpeaking(false);
    }

    public void FlushIfIdle()
    {
        lock (gate)
            if ((audio.Length > 0 || speaking) && Stopwatch.GetElapsedTime(lastPacket).TotalMilliseconds >= QuietMilliseconds)
            {
                Flush();
                SetSpeaking(false);
                Capture.Emit(new { type = "level", source, value = 0 });
            }
    }

    public void Flush()
    {
        lock (gate)
        {
            if (directory != null && voiced >= minimumSpeech)
            {
                string file = Path.Combine(directory, $"{Guid.NewGuid():N}.wav");
                using (var wav = new WaveFileWriter(file, Capture.SpeechFormat))
                    wav.Write(audio.GetBuffer(), 0, (int)audio.Length);
                Capture.Emit(new { type = "segment", path = file, source, at = started, speechEndedAt, duration = audio.Length / (2.0 * Rate), voicedDuration = voiced / (double)Rate });
            }
            audio.SetLength(0);
            voiced = 0;
        }
    }

    public void Dispose() => audio.Dispose();
}
