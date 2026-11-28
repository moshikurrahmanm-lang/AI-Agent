import type {
  CodeSnippetItem,
  DisplayTelemetry,
  GeneratedImageItem,
  LanguagePreference,
  NewsItem,
  UiAction,
  YouTubeVideoItem,
} from "../types/assistant";

function downsampleBuffer(
  inputBuffer: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number,
): Float32Array {
  if (inputSampleRate === targetSampleRate) {
    return inputBuffer;
  }
  const ratio = inputSampleRate / targetSampleRate;
  const outputLength = Math.max(1, Math.round(inputBuffer.length / ratio));
  const result = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i++) {
    const srcIndex = i * ratio;
    const lower = Math.floor(srcIndex);
    const upper = Math.min(lower + 1, inputBuffer.length - 1);
    const fraction = srcIndex - lower;
    result[i] = inputBuffer[lower] * (1 - fraction) + inputBuffer[upper] * fraction;
  }
  return result;
}

export class LiveSessionManager {
  private ws: WebSocket | null = null;
  private audioContext: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private zeroGain: GainNode | null = null;

  // Audio playback state
  private playbackContext: AudioContext | null = null;
  private nextPlayTime: number = 0;
  private isPlaying: boolean = false;
  public isMuted: boolean = false;

  // Buffered transcription for current turn
  private currentInputTranscript: string = "";
  private currentOutputTranscript: string = "";

  public onStateChange: (state: "idle" | "listening" | "processing" | "speaking") => void = () => {};
  public onMessage: (sender: "user" | "mayra", text: string) => void = () => {};
  public onCommand: (url: string) => void = () => {};
  public onAction: (action: UiAction) => Promise<string> | string = () => "Executed";
  public onNews: (items: NewsItem[]) => void = () => {};
  public onYouTubeResults: (items: YouTubeVideoItem[], query?: string) => void = () => {};
  public onGeneratedImage: (image: GeneratedImageItem) => void = () => {};
  public onCodeSnippet: (snippet: CodeSnippetItem) => void = () => {};
  public onLiveTranscript: (sender: "user" | "mayra", text: string) => void = () => {};
  public onError: (message: string) => void = () => {};

  async start(language: LanguagePreference = "auto"): Promise<void> {
    this.onStateChange("processing");

    // Initialize Audio Contexts
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.audioContext = new AudioContextClass({ sampleRate: 16000 });
    this.playbackContext = new AudioContextClass({ sampleRate: 24000 });

    if (this.audioContext.state === "suspended") {
      await this.audioContext.resume();
    }
    if (this.playbackContext.state === "suspended") {
      await this.playbackContext.resume();
    }
    this.nextPlayTime = this.playbackContext.currentTime;

    // Get Microphone first so permission errors are surfaced directly
    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          sampleRate: 16000,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      this.stop();
      throw err;
    }

    try {
      this.source = this.audioContext.createMediaStreamSource(this.mediaStream);
      this.processor = this.audioContext.createScriptProcessor(4096, 1, 1);
      // Use a zero-gain node so onaudioprocess runs cleanly without speaker feedback
      this.zeroGain = this.audioContext.createGain();
      this.zeroGain.gain.value = 0;

      const actualSampleRate = this.audioContext.sampleRate;

      this.processor.onaudioprocess = (e) => {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        const rawInput = e.inputBuffer.getChannelData(0);
        const inputData = downsampleBuffer(rawInput, actualSampleRate, 16000);

        const pcm16 = new Int16Array(inputData.length);
        for (let i = 0; i < inputData.length; i++) {
          const s = Math.max(-1, Math.min(1, inputData[i]));
          pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }

        const buffer = new ArrayBuffer(pcm16.length * 2);
        const view = new DataView(buffer);
        for (let i = 0; i < pcm16.length; i++) {
          view.setInt16(i * 2, pcm16[i], true);
        }

        let binary = "";
        const bytes = new Uint8Array(buffer);
        for (let i = 0; i < bytes.byteLength; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        const base64Data = btoa(binary);

        this.ws.send(JSON.stringify({ type: "audio", data: base64Data }));
      };

      this.source.connect(this.processor);
      this.processor.connect(this.zeroGain);
      this.zeroGain.connect(this.audioContext.destination);

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${protocol}//${window.location.host}/api/live?lang=${encodeURIComponent(language)}`;

      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        this.ws = ws;
        let settled = false;

        ws.onopen = () => {
          // Wait for server's { type: "open" } confirmation from Gemini Live
        };

        ws.onmessage = async (event) => {
          try {
            const msg = JSON.parse(event.data);

            if (msg.type === "open") {
              this.onStateChange("listening");
              if (!settled) {
                settled = true;
                resolve();
              }
              return;
            }

            if (msg.type === "audio" && typeof msg.data === "string") {
              this.onStateChange("speaking");
              this.playAudioChunk(msg.data);
              return;
            }

            if (msg.type === "interrupted") {
              this.flushTranscripts();
              this.stopPlayback();
              this.onStateChange("listening");
              return;
            }

            if (msg.type === "inputTranscript" && typeof msg.text === "string") {
              this.currentInputTranscript += msg.text;
              this.onLiveTranscript("user", this.currentInputTranscript.trim());
              return;
            }

            if (msg.type === "outputTranscript" && typeof msg.text === "string") {
              this.currentOutputTranscript += msg.text;
              this.onLiveTranscript("mayra", this.currentOutputTranscript.trim());
              return;
            }

            if (msg.type === "text" && typeof msg.text === "string") {
              this.onMessage("mayra", msg.text);
              return;
            }

            if (msg.type === "news" && Array.isArray(msg.items)) {
              this.onNews(msg.items);
              return;
            }

            if (msg.type === "youtubeResults" && Array.isArray(msg.items)) {
              this.onYouTubeResults(
                msg.items,
                typeof msg.query === "string" ? msg.query : undefined,
              );
              return;
            }

            if (msg.type === "generatedImage" && msg.image) {
              this.onGeneratedImage(msg.image as GeneratedImageItem);
              return;
            }

            if (msg.type === "codeSnippet" && msg.snippet) {
              this.onCodeSnippet(msg.snippet as CodeSnippetItem);
              return;
            }

            if (msg.type === "turnComplete") {
              this.flushTranscripts();
              return;
            }

            if (msg.type === "toolCall" && Array.isArray(msg.functionCalls)) {
              const functionResponses: Array<{
                name: string;
                id: string;
                response: Record<string, unknown>;
              }> = [];

              for (const call of msg.functionCalls) {
                const args = (call.args || {}) as Record<string, unknown>;
                let resultText = "Action executed.";

                try {
                  if (
                    call.name === "clickElement" ||
                    call.name === "typeText" ||
                    call.name === "pressKey" ||
                    call.name === "sendMessage" ||
                    call.name === "executeBrowserAction" ||
                    call.name === "searchYouTube" ||
                    call.name === "playYouTubeVideo" ||
                    call.name === "searchFacebook" ||
                    call.name === "openFacebookProfile" ||
                    call.name === "openMessengerThread" ||
                    call.name === "sendMessengerReply" ||
                    call.name === "executeLearnedSkill" ||
                    call.name === "generateImage" ||
                    call.name === "showCodeOnDisplay" ||
                    call.name === "startScreenShare" ||
                    call.name === "pcScreenClick" ||
                    call.name === "pcTypeAndEnter" ||
                    call.name === "manageAppWindow" ||
                    call.name === "confirmPendingAction" ||
                    call.name === "respondToIncomingMessage"
                  ) {
                    resultText = await this.onAction({
                      name: call.name,
                      args,
                    } as UiAction);
                  }
                } catch (err) {
                  resultText = err instanceof Error ? err.message : "Failed to execute action.";
                }

                functionResponses.push({
                  name: call.name,
                  id: call.id,
                  response: { result: resultText },
                });
              }

              if (this.ws && this.ws.readyState === WebSocket.OPEN && functionResponses.length > 0) {
                this.ws.send(
                  JSON.stringify({
                    type: "toolResponse",
                    functionResponses,
                  }),
                );
              }
              return;
            }

            if (msg.type === "error") {
              const errMessage = typeof msg.message === "string" ? msg.message : "Live session error";
              if (!settled) {
                settled = true;
                reject(new Error(errMessage));
              } else {
                this.onError(errMessage);
              }
              this.stop();
              return;
            }

            if (msg.type === "close") {
              this.stop();
            }
          } catch (err) {
            console.error("Failed to handle Live WS message:", err);
          }
        };

        ws.onerror = () => {
          if (!settled) {
            settled = true;
            reject(new Error("Failed to connect to Live session server."));
          } else {
            this.onError("Live connection error.");
          }
          this.stop();
        };

        ws.onclose = () => {
          if (!settled) {
            settled = true;
            reject(new Error("Live session closed before opening."));
          }
          this.stop();
        };
      });
    } catch (error) {
      this.stop();
      throw error;
    }
  }

  private flushTranscripts() {
    const userText = this.currentInputTranscript.trim();
    if (userText) {
      this.onMessage("user", userText);
      this.currentInputTranscript = "";
    }
    const mayraText = this.currentOutputTranscript.trim();
    if (mayraText) {
      this.onMessage("mayra", mayraText);
      this.currentOutputTranscript = "";
    }
  }

  private playAudioChunk(base64Data: string) {
    if (!this.playbackContext || this.isMuted) return;

    try {
      const binaryString = atob(base64Data);
      const len = binaryString.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      const buffer = new Int16Array(bytes.buffer);
      const audioBuffer = this.playbackContext.createBuffer(1, buffer.length, 24000);
      const channelData = audioBuffer.getChannelData(0);
      for (let i = 0; i < buffer.length; i++) {
        channelData[i] = buffer[i] / 32768.0;
      }

      const source = this.playbackContext.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(this.playbackContext.destination);

      const currentTime = this.playbackContext.currentTime;
      if (this.nextPlayTime < currentTime) {
        this.nextPlayTime = currentTime;
      }

      source.start(this.nextPlayTime);
      this.nextPlayTime += audioBuffer.duration;
      this.isPlaying = true;

      source.onended = () => {
        if (this.playbackContext && this.playbackContext.currentTime >= this.nextPlayTime - 0.1) {
          this.isPlaying = false;
          this.onStateChange("listening");
        }
      };
    } catch (e) {
      console.error("Error playing chunk", e);
    }
  }

  private stopPlayback() {
    if (this.playbackContext) {
      this.playbackContext.close().catch(() => {});
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.playbackContext = new AudioContextClass({ sampleRate: 24000 });
      this.nextPlayTime = this.playbackContext.currentTime;
      this.isPlaying = false;
    }
  }

  stop() {
    this.flushTranscripts();

    if (this.processor) {
      this.processor.disconnect();
      this.processor = null;
    }
    if (this.zeroGain) {
      this.zeroGain.disconnect();
      this.zeroGain = null;
    }
    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    if (this.audioContext) {
      this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }
    if (this.playbackContext) {
      this.playbackContext.close().catch(() => {});
      this.playbackContext = null;
      this.isPlaying = false;
      this.nextPlayTime = 0;
    }

    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    }

    this.onStateChange("idle");
  }

  sendText(text: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "text", text }));
    }
  }

  sendVideoFrame(base64Jpeg: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && base64Jpeg) {
      this.ws.send(JSON.stringify({ type: "video", data: base64Jpeg }));
    }
  }

  sendTelemetry(telemetry: DisplayTelemetry) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "telemetry", telemetry }));
    }
  }
}
