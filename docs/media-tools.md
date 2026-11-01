# Local agent media tools

The Electron host exposes the same media tools to Codex (app-server dynamic tools) and Claude Code (an in-process SDK MCP server). Agent processes receive schemas and sanitized results, never provider credentials. Generation writes ordinary images and MP4 files to the session directory. Existing file observation and OP recording capture the resulting files and chat updates without replaying API calls.

## Supported generation

- `media_generate_image`: Nano Banana 2, PPIO native `gemini-3.1-flash-image`, one image per job, 1K/2K/4K. Up to four local reference images, total 30 MB.
- `media_generate_video`: Seedance 2.0 via Novita, 720p, integer duration 5–15 seconds. `text` and `reference` modes only. No first/last-frame strategy.
- Reference mode supports up to nine images, three videos, and three audio files. A video or image is required; audio alone is not sufficient. Video references are 2–15 seconds each and at most 15 seconds combined. Audio references are approximately 2–15 seconds.
- `media_capabilities`: configuration availability and validated limits, no credentials.
- `media_job_status`: session-scoped status; optional wait up to 30 seconds. Only `succeeded` promises a local output file.

Example user request:

> 用 `素材/参考视频.mp4` 作为参考，保持角色造型，做一个 5 秒的缓慢推进镜头，保存到 `镜头/01.mp4`。

The agent selects `reference` mode and supplies a stable `requestId`, prompt, `outputPath`, and `durationSeconds: 5`. Reference paths in the generation prompt are resolved automatically, or can be provided explicitly in `references`. Use backticks or quotes for paths containing spaces. Paths are relative to the immutable session working directory, never the current canvas navigation location. Missing references fail before a paid generation request. Remote URLs, traversal, and links escaping the session are rejected. `ffprobe` is required for local video/audio duration validation (`CANVAS_MEDIA_FFPROBE` can specify its absolute path).

Images preserve their actual returned format. If a request says `.png` but the provider returns JPEG, the result is saved as `.jpg`; use the returned `outputPath`. Existing output files are never overwritten. Files are published by an exclusive link after a complete temporary write, so the canvas does not observe partial media files.

## Host configuration

Outside the project, create `media-host.json` in Electron's user-data directory:

```json
{"credentialsFile":"/absolute/private/media-secrets.env"}
```

The private file uses these names (values omitted):

```dotenv
GenPpioApiKey=
GenNovitaApiKey=
R2AccountId=
R2AccessKeyId=
R2SecretAccessKey=
R2UploadsBucket=
```

Only these entries are read; the file is not sourced as shell code. Alternatively the host accepts `CANVAS_MEDIA_PPIO_KEY`, `CANVAS_MEDIA_NOVITA_KEY`, `CANVAS_MEDIA_R2_ACCOUNT_ID`, `CANVAS_MEDIA_R2_ACCESS_KEY_ID`, `CANVAS_MEDIA_R2_SECRET_ACCESS_KEY`, and `CANVAS_MEDIA_R2_BUCKET`. `CANVAS_MEDIA_CREDENTIALS_FILE` overrides the host configuration file. All `CANVAS_MEDIA_*`, `GEN_*`, `R2_*`, `VOLCENGINE_*`, and `AWS_*` variables are removed from child agent environments.

Reference video/image/audio files are uploaded to unique temporary objects in the configured R2 uploads bucket. The host creates a short-lived signed URL, registers it using Novita's `CreateAsset`, waits for `Active`, and sends an `asset://` reference to Seedance. Uploaded staging objects are deleted after registration/submission, including failure paths. Signed URLs and asset IDs never appear in tool responses. No public local server or tunnel is created.

This local setup separates provider credentials from the model protocol; it is **not an OS security boundary against arbitrary code running as the same user**. In particular, a CLI with unrestricted local read access could independently read an existing private credential file. Do not advertise this as strict secret isolation. For untrusted agents or distribution, host provider adapters and credentials in a separate authenticated service/OS identity, and let this host pass only scoped job requests. Moving a secret into a different project or Keychain alone does not solve that boundary. The current implementation refuses a generation workspace containing the credential file or private job directory, but that is only an accidental-exposure guard.

## Modules and lifecycle

`src/main/media/contracts.ts` owns strict argument schemas and tool descriptions. `files.ts` resolves references and validates file boundaries. `storage.ts` stages local media. `provider.ts` owns fixed provider routes, authentication, asset registration, and response parsing. `service.ts` owns admission, idempotency, durable job state, output publication, and public status. `bootstrap.ts` reads host-only configuration. UI types are in `src/core/media.ts` and the progress card in `MediaJobCard.tsx`.

The host durably records a reservation before contacting a provider. Requests with the same session, turn and `requestId` return the same job; changed parameters under that key are rejected. Concurrent requests are limited to two, with four images and three videos per agent turn. Different sessions cannot inspect each other's jobs. The provider task ID is persisted privately, enabling polling after restart without creating another video. No paid POST is automatically retried. A lost response after a provider accepted a request may leave an uncertain outcome: do not automatically submit again.

Video polling stops after 30 minutes or host shutdown. `interrupted` means local observation stopped; it does not cancel a remote job or its cost. Status queries can resume polling if a provider task ID is known. Image responses are synchronous upstream; an interrupted image response cannot be resumed by task ID. This release does not offer provider cancellation or guaranteed retrieval after a crash between remote acceptance and durable ID storage.

New Codex threads declare dynamic tools when started. Existing pre-tool sessions start a fresh underlying Codex thread with recent visible conversation supplied as context, while preserving the client's visible history. Claude's SDK server is registered on each run. Both bridges dispatch through the same service. Tool completion events and resulting files use the existing recording pipeline; website playback remains read-only and requires no provider credentials.

## Verification

`tests/media.test.mts` covers strict modes/durations, relative paths, symlink escape rejection, duplicate paid submissions, ownership, restart polling, secret redaction, native provider payloads, reference asset roles, cleanup, and environment isolation. Live generation is deliberately not part of automated tests because it incurs charges. It uses the same service and adapters as the application.

## Recording recovery

A media result can recover after a temporary download or polling error. Recording retains the previous terminal tool observation and gives the recovered observation a new `:resume-N` identity; it does not rewrite the earlier terminal event. Both observations retain the same media job ID. The website groups these into the latest visible job state while the source OPs remain available.

If recording stops unexpectedly, **Save recorded content** exports the valid prefix. **Continue existing recording** validates a selected saved bundle, retains its original OPs and resources, then observes the current directory and subsequent conversation. An explicit resume chapter marks this boundary. Changes missed during the interruption are observed at resume time, not backdated to invented generation times; the pause between capture segments is excluded from presentation time.
