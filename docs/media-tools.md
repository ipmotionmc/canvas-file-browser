# Local agent media tools

The Electron host exposes the same media tools to Codex (app-server dynamic tools) and Claude Code (an in-process SDK MCP server). Agent processes receive schemas and sanitized results, never provider credentials. Generation writes ordinary images and MP4 files to the session directory. Existing file observation and OP recording capture the resulting files and chat updates without replaying API calls.

## Supported generation

- `media_generate_image`: Nano Banana 2 via PPIO or Novita, one image per job, 512 to 4K, 14 shapes or automatic, optional deep thinking and web search. Up to 14 reference images, 30 MB in total.
- `media_generate_video`: Seedance 2.0, 2.5 and 2.6. `text`, `reference` and `frames` modes, where `frames` takes a first and an optional last frame. `durationSeconds: -1` lets the model decide, and `returnLastFrame` also saves the last frame as a picture. Before reserving a job or uploading references, the host reads image headers and checks [Seedance reference dimensions](https://docs.volcengine.com/docs/ark/video-generation-tutorial?lang=zh). Each side must be 300–6000 px and width divided by height must be 0.4–2.5. The original image and its hash stay unchanged.
- `media_generate_audio`: Seed Audio 1.5 through the generation service only. Music, effects and spoken lines in one MP3 or WAV of up to six minutes, with optional SRT subtitles. References are up to six recordings and one clip, or one picture alone. The clip may have 172,800–2,086,876 pixels, so 1080p fits and larger exports do not.
- Limits depend on the model and come from [models.json](../services/generation/models.json), which the interface, these tools and the generation service share.

| Seedance | Resolution | Seconds | References (image, video, audio) | Clips and recordings |
| --- | --- | --- | --- | --- |
| 2.6 | 720p, 1080p, 4K | 4–30 | 30, 10, 10 | 2–30 s each, 30 s in total |
| 2.6 Flash | 480p–1080p | 4–30 | 10, 5, 5 | same |
| 2.5 | 480p–4K | 4–30 | 30, 10, 10 | same |
| 2.5 Flash | 480p, 720p | 4–30 | 10, 5, 5 | same |
| 2.0 | 480p–4K | 4–15 | 9, 3, 3 | 2–15 s each, 15 s in total |
| 2.0 Fast and Mini | 480p, 720p | 4–15 | 9, 3, 3 | same as 2.0 |

- The 2.5 and 2.6 families decide from the prompt whether to use a clip as reference, edit it or extend it. Editing and extending need `aspectRatio: auto`, and editing also needs `durationSeconds: -1`. First and last frames always follow the first picture's shape. Audio alone is accepted as a reference; 2.0 also needs a picture or a clip.
- With keys kept on this computer, PPIO offers 2.5 and 2.0, and Novita offers 2.0. The 2.6 family, 2.5 Flash and audio need the [generation service](../services/generation/README.md) with a Volcengine key.
- `media_transcribe`: the words of a recording or a video, through the generation service only. The host takes the sound out with FFmpeg (one channel, about 20 MB an hour), so the picture and the file's name stay on this computer. It saves `<name>-文字稿.md` and `<name>-文字稿.srt` beside the source. A call waits up to 45 seconds; the same call again goes on waiting and is not charged again while the app runs. An unfinished transcription does not survive closing the app. People start the same work from a file's menu, the bar below it on the canvas, or its preview.
- `media_capabilities`: configuration availability and validated limits, no credentials.
- `media_job_status`: session-scoped status; optional wait up to 30 seconds. Only `succeeded` promises a local output file.

- `media_sequence` schedules one to six explicitly requested video shots and optional keyframes. `media_sequence_status` reads progress and can stop pending work.

Example user request:

> 用 `素材/参考视频.mp4` 作为参考，保持角色造型，做一个 5 秒的缓慢推进镜头，保存到 `镜头/01.mp4`。

The agent selects `reference` mode and supplies a stable `requestId`, prompt, `outputPath`, and `durationSeconds: 5`. Reference paths in the generation prompt are resolved automatically, or can be provided explicitly in `references`. Use backticks or quotes for paths containing spaces. Paths are relative to the immutable session working directory, never the current canvas navigation location. Missing references fail before a paid generation request. Remote URLs, traversal, and links escaping the session are rejected. `ffprobe` is required for local video/audio duration validation (`CANVAS_MEDIA_FFPROBE` can specify its absolute path).

Images preserve their actual returned format. If a request says `.png` but the provider returns JPEG, the result is saved as `.jpg`; use the returned `outputPath`. Existing output files are never overwritten. Files are published by an exclusive link after a complete temporary write, so the canvas does not observe partial media files.

## Resumable shot sequences on desktop

The Agent can interpret a storyboard with any column layout. When the user requests shot generation and a simple final cut, the Agent can submit one plan like the following.

```json
{
  "requestId": "mountains-take-1",
  "shots": [
    {
      "image": { "prompt": "晨雾里的山谷", "outputPath": "素材/山谷.png" },
      "video": { "prompt": "镜头缓慢推进", "outputPath": "镜头/开场.mp4", "durationSeconds": 5 }
    },
    { "video": { "prompt": "云层中露出山顶", "outputPath": "镜头/山顶.mp4", "durationSeconds": 5 } }
  ],
  "film": { "outputPath": "成片/第一版.mp4", "aspectRatio": "16:9" }
}
```

Each shot has a required video and an optional new image. The video automatically receives that image using its actual saved extension and SHA-256. Refer only to existing files in prompts and explicit references. Choose distinct file stems for generated assets so their single-use seed files stay distinct. Include `film` only for a requested straight cut. All videos must succeed and match their recorded hashes before local FFmpeg validation and export in storyboard order. Use `media_assemble` for custom edits with existing assets.

Call `media_sequence_status` with the same `requestId` and optional `waitSeconds` up to 30. An empty object lists the ten latest plans in the session. The plan ID is stable across turns in this session. A repeated submission returns its current state, and changed arguments under the same ID are rejected. Repeating a generation intentionally requires a new plan ID and new output paths.

The desktop host saves plans under its private media state in `sequences/`. It derives progress from the original job ledger. Two generation slots are shared with individual submissions and recovery. Missing receipts or uncertain image outcomes block dependent steps. Independent shots continue. At startup the host resumes known video IDs and dispatches untouched steps. The original conversation receives progress and a preview link even if the Agent turn has ended. Restarting the desktop application resumes the saved media plan only. The language model session and the separate workspace web planner have their own lifecycles.

The desktop Agent interprets the brief and maps it to the built-in `media_sequence` task. Its structured inputs belong to the execution queue. Users may provide free text, documents or tables with their own headers and column order. Preserve source files. The optional table preset only fills seed drafts when explicitly selected.

The ordinary workspace step shows progress and a verified film preview when available. Expand the native file disclosure to see submitted keyframes and videos in shot order. Click a filename to preview it, or use its locate button to focus the file or its live seed on the canvas. Nearby keyframes already loaded on the canvas are framed alongside the clip when both remain legible. Selecting a linked file on the canvas reveals its row in the active conversation. The same file actions expose seed prompts and query-only recovery for interrupted jobs with stored provider handles. The full directory diff remains expandable.

The workspace step can stop pending steps and local assembly. The Agent may also send `stop: true` with a specific request ID at the user's request. Already submitted provider jobs continue through retrieval and keep their own seed records. Closing the app preserves pending work for startup.

## Host configuration

The recommended setup is the separate [generation service](../services/generation/README.md). Set `CANVAS_MEDIA_SERVICE_URL` and `CANVAS_MEDIA_SERVICE_TOKEN` in the file below and leave the provider keys empty. The host then holds only an access token; job records, admission, recovery and output files stay local. The rest of this section describes direct mode with keys on this computer.

Copy [the environment template](../.env.example) into Electron's user-data directory as `.env`. On macOS this is `~/Library/Application Support/canvas-file-browser/.env`. Keep it private (mode `0600`) and restart the app after editing. No database connection, AWS session or credentials in the renderer are needed. The host never searches the open project for configuration.

| Setting | Template | Purpose |
| --- | --- | --- |
| `CANVAS_MEDIA_IMAGE_PROVIDER` | `novita` | Nano Banana 2 via the native Gemini image API |
| `CANVAS_MEDIA_VIDEO_PROVIDER` | `ppio` | Seedance via the metered Seedance-CN route with matching asset registration |
| `CANVAS_MEDIA_NOVITA_KEY` and `CANVAS_MEDIA_PPIO_KEY` | empty | Each selected gateway needs its own key |
| `CANVAS_MEDIA_R2_ACCOUNT_ID`, `CANVAS_MEDIA_R2_ACCESS_KEY_ID`, `CANVAS_MEDIA_R2_SECRET_ACCESS_KEY`, `CANVAS_MEDIA_R2_BUCKET` | empty | All four enable video references. Text-only video and inline image references work without R2. |

Both selectors accept `novita` and `ppio`. Omitting the selectors preserves the original PPIO image and Novita video defaults. Changing providers affects new submissions. Keep the previous gateway key until its outstanding tasks are complete. A missing key disables the selected capability. There is no automatic failover for paid requests.

The host reads one file at startup, in priority order.

1. An absolute path in `CANVAS_MEDIA_CREDENTIALS_FILE`.
2. The user-data `.env`.
3. The legacy absolute path in user-data `media-host.json` under `credentialsFile`.

Individual nonempty `CANVAS_MEDIA_*` process variables override file entries. The parser also recognizes legacy `GenPpioApiKey`, `GenNovitaApiKey`, `R2AccountId`, `R2AccessKeyId`, `R2SecretAccessKey`, `R2UploadsBucket` and the corresponding uppercase snake-case iPlex names in the selected file. It never executes shell commands or copies values into the environment. Agent process environments filter media and cloud credentials.

Reference video/image/audio files are uploaded to unique temporary objects in the configured R2 uploads bucket. The host creates a short-lived signed URL, registers it using the selected video gateway's `CreateAsset`, waits for `Active`, and sends an `asset://` reference to Seedance. The host attempts to delete temporary objects before video submission and on registration failure. Configure bucket expiration for abandoned uploads. Signed URLs and asset IDs never appear in tool responses. No public local server or tunnel is created.

This local setup separates provider credentials from the model protocol; it is **not an OS security boundary against arbitrary code running as the same user**. In particular, a CLI with unrestricted local read access could independently read an existing private credential file. Do not advertise this as strict secret isolation. For untrusted agents or distribution, host provider adapters and credentials in a separate authenticated service/OS identity, and let this host pass only scoped job requests. Moving a secret into a different project or Keychain alone does not solve that boundary. The current implementation refuses a generation workspace containing the credential file or private job directory, but that is only an accidental-exposure guard.

## Modules and lifecycle

`src/main/media/contracts.ts` owns strict argument schemas, tool descriptions and job limits. `agentBridge.ts` adapts validated tool calls to session-bound actions and sanitizes responses. `files.ts` resolves references and validates file boundaries. `storage.ts` stages local media. `provider.ts` assembles adapters behind `providers/contracts.ts`. The following modules are independent of Electron and the agent protocol.

| Module under `src/main/media/providers` | Responsibility |
| --- | --- |
| `routes.ts` | Pair fixed gateway origins, model IDs, asset and task endpoints |
| `transport.ts` | Bound response sizes, prevent credential redirects, download MP4 without authorization headers |
| `prompt.ts` | Resolve ordered file mentions for both adapters |
| `assets.ts` | Stage, register, check and clean up reference assets |
| `gemini.ts` | Build native image requests and validate image responses |
| `seedance.ts` | Submit video tasks and normalize remote task states |
| `remote.ts` | Call the generation service, which holds every provider key |
| `../transcripts.ts` | Take the sound out, follow a transcription, write the manuscript and subtitles |
| `rejection.ts` | Turn moderation and task errors into advice |

`service.ts` owns admission, idempotency, durable job state, output publication, and public status. `bootstrap.ts` reads host-only configuration. UI types are in `src/core/media.ts` and the progress card in `MediaJobCard.tsx`.

The host durably records a reservation before contacting a provider. Requests with the same session, turn and `requestId` return the same job; changed parameters under that key are rejected. Concurrent requests are limited to two, with up to six images, six videos and six audio tracks per agent turn. The limit includes queued reservations. Read the remaining slots in `media_capabilities` before adding to the plan. Different sessions cannot inspect each other's jobs. The provider task ID and video channel are persisted privately, enabling polling after restart without creating another video. No paid POST is automatically retried. A lost response after a provider accepted a request may leave an uncertain outcome: do not automatically submit again.

When a submission returns HTTP 429, the rejected seed stays failed. The desktop queue pauses new submissions of that media kind until the supplied `Retry-After` expires, with a 30 second fallback. Pending shots report `retryAfterSeconds` and keep their reservation. The cooldown is local to the running host. Polling existing tasks continues independently.

`media_assemble` applies duration and output-size bounds, then checks the finished streams. For custom shell mixes on POSIX systems, use `"$CANVAS_FFMPEG"` when available. The per-turn launcher applies a file-size limit to common uncompressed audio outputs when the command omits `-fs`. Absolute encoder paths and shells that replace PATH can bypass the launcher. Always bound generated inputs, trim each track, and specify duration and size explicitly.

At desktop startup, `bootstrap.ts` queues unfinished videos with durable provider IDs after local archive recovery. Up to two resume concurrently across projects. The workspace server manages its own tenant-scoped recovery. Both use `videoResult.ts`, which only has access to polling and downloading. A failed transfer starts again from a freshly queried URL. Polling failures and download failures have separate budgets of five retries per observation window. A successful poll resets only the poll failure count. Delays start at about five seconds, double up to one minute and respect a longer `Retry-After` within the window. The service rejects partial downloads and checks for an occupied output path before retrieval and before publication.

Video polling stops after 30 minutes or host shutdown. `interrupted` means local observation stopped; it does not cancel a remote job or its cost. Status queries can resume polling if a provider task ID is known. Image responses are synchronous upstream; an interrupted image response cannot be resumed by task ID. This release does not offer provider cancellation or guaranteed retrieval after a crash between remote acceptance and durable ID storage.

New Codex threads declare dynamic tools when started. Existing pre-tool sessions start a fresh underlying Codex thread with recent visible conversation supplied as context, while preserving the client's visible history. Claude's SDK server is registered on each run. Both bridges dispatch through the same service. Tool completion events and resulting files use the existing recording pipeline; website playback remains read-only and requires no provider credentials.

## Verification

`tests/sequences.test.mts` exercises simulated provider outages, restart, single-use seeds, scoped cancellation, and local FFmpeg export and preview delivery. `tests/media.test.mts` and `tests/mediaProviders.test.mts` cover strict modes/durations, relative paths, symlink escape rejection, duplicate paid submissions, ownership, restart polling, secret redaction, native provider payloads, reference asset roles, cleanup, and environment isolation. Live generation is deliberately not part of automated tests because it incurs charges. It uses the same service and adapters as the application.

## Recording recovery

A media result can recover after a temporary download or polling error. Recording retains the previous terminal tool observation and gives the recovered observation a new `:resume-N` identity; it does not rewrite the earlier terminal event. Both observations retain the same media job ID. The website groups these into the latest visible job state while the source OPs remain available.

If recording stops unexpectedly, **Save recorded content** exports the valid prefix. **Continue existing recording** validates a selected saved bundle, retains its original OPs and resources, then observes the current directory and subsequent conversation. An explicit resume chapter marks this boundary. Changes missed during the interruption are observed at resume time, not backdated to invented generation times; the pause between capture segments is excluded from presentation time.
