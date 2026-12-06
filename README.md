# AI video and ecommerce image workflows for n8n

Turn a brief into an MP4, animate a product photo, or generate a batch of catalog images through the ClipRelay AI API. Start with **01** for a single video or **03** for a Sheets or Make pipeline.

[Estimate a run](https://cliprelayai.com/calculator) · [Compare video models](https://cliprelayai.com/compare/video-models) · [Get an API key and check usage](https://cliprelayai.com/relay)

## Pick a workflow

| Import file | Input | Output |
|---|---|---|
| [01 · Text to video](workflows/01-seedance-2-5-text-to-video-polling.json) | A prompt in **Brief** | 5-second Seedance 2.5 MP4 at 720p |
| [02 · Vertical product ad](workflows/02-product-photo-to-9-16-ugc-ad.json) | One photo URL and verified product facts | Two-shot storyboard and 9:16 Seedance 2.5 or Kling 4.0 MP4 |
| [03 · Catalog batch](workflows/03-batch-seedream-5-5-ecommerce-images.json) | Google Sheets rows or an authenticated JSON POST | One square Seedream 5.5 image URL per row, with SKU |
| [04 · Draft and review](workflows/04-480p-draft-approval-to-1080p.json) | A brief and a human decision | 480p preview, then a new 1080p MP4 only on approval |

## Import and run

1. Use a trusted self-hosted n8n instance with built-in Code nodes enabled. Fund your ClipRelay account and create a scoped API key with a spending limit.
2. Inject `CLIPRELAY_API_KEY` through your host's secret manager into the n8n process and execution workers. Restart them. The HTTP nodes read `$env.CLIPRELAY_API_KEY`. If environment access is blocked, set `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` **only on an isolated instance with trusted workflow editors**. This permits access to other environment variables too. See [n8n security settings](https://docs.n8n.io/hosting/configuration/environment-variables/security/). Managed instances that disallow custom environment variables cannot run these files unchanged.
3. Download the repository ZIP and extract it. In n8n create a workflow, open the **⋯** menu, choose **Import from File**, and select one JSON from `workflows/`. Save it. All templates import inactive.
4. Configure the selected input below. For 01 or 04 edit the prompt in **Brief**. For 02 set `image`, `facts` and `model` in **Product**. Use a publicly fetchable HTTPS photo you have permission to use, ideally cropped to 9:16. The language model reads the facts. The video model receives the photo as its first frame.
5. Choose **Execute workflow** for manual runs. **This submits paid requests.** Open **Download MP4 → Binary → data** to save the video, or connect a storage node. For 03, copy the URLs from **Results** and archive the images promptly. Signed links expire.

## Request flow

```mermaid
flowchart TD
  Brief["01 or 04 · Brief"] --> Submit["POST /v1/video/generations"]
  Photo["02 · Product facts"] --> Chat["POST /v1/chat/completions"]
  Chat --> Frame["Storyboard + product photo"]
  Frame --> Submit
  Submit --> Wait["Wait 30 seconds"]
  Wait --> Poll["GET /v1/tasks/{id}"]
  Poll -->|in_progress, below limit| Wait
  Poll -->|failed| Refund["Record refund status"]
  Poll -->|error or limit| Stop["Inspect existing task"]
  Poll -->|completed| Draft{"480p review stage?"}
  Draft -->|no| MP4["Download signed MP4"]
  Draft -->|yes| Review["Preview + authenticated reviewer POST"]
  Review -->|approve matching task| Final["Same brief at 1080p"]
  Final --> Submit
  Review -->|reject or timeout| End["No final render"]
  Rows["03 · Sheets or webhook"] --> Validate["Validate entire batch"]
  Validate --> Loop["Next row"]
  Loop -->|one item| Image["POST /v1/images/generations"]
  Image --> Record["Attach SKU and URL"]
  Record --> Loop
  Loop -->|done| Results["Collect results"]
```

## 03 · Google Sheets or Make

Keep the input path you need. Remove the unused trigger and its input node(s) in your imported copy so n8n does not request unused credentials.

- **Sheets** — Connect Google Sheets OAuth2 in **Read rows**, select the spreadsheet and tab, and put `sku`, `prompt`, `resolution` in row 1. Run **Start** manually. Each run reads the tab again.
- **Webhook** — Configure a separate Header Auth credential on **Batch POST**, for example a private `X-Batch-Token` header. Publish the workflow and copy its production HTTPS webhook URL. In Make, aggregate rows into one array, then use **HTTP → Make a request** to POST JSON with that header. These files import into n8n. Make acts as the caller.

```json
{
  "rows": [
    {"sku":"C01","prompt":"White ceramic cup on a pale studio backdrop","resolution":"1k"},
    {"sku":"C02","prompt":"Blue ceramic cup in soft window light","resolution":"2k"}
  ]
}
```

Send 1–20 rows. Each prompt is required and limited to 3,000 characters. Resolution defaults to 1K and SKU defaults to the row number. Use stable, unique SKUs for reconciliation. The webhook acknowledges receipt immediately. Validation and generation happen afterward. Check **Executions** or connect **Results** to a private destination to deliver results back to your team. On partial failure inspect earlier **Image record** runs and submit only missing rows. Repeated batches are billable.

## 04 · Approve a draft

1. Set a separate Header Auth credential on **Reviewer POST**, such as `X-Review-Token`. Give access only to authorized reviewers. Ensure n8n advertises a reachable HTTPS webhook address.
2. Run the workflow. While **Reviewer POST** is waiting, open the execution and inspect **Review details**. Watch `video_url` and copy `id` and `approval_url` from this execution. Keep both URLs private.
3. After review, POST to that exact `approval_url` using your review header and `Content-Type: application/json`. Replace the task ID below with the draft's exact ID.

```json
{"decision":"approve","task_id":"DRAFT_TASK_ID"}
```

Use `reject` to decline. A mismatched ID, missing approval or 12-hour timeout ends the workflow without a second submission. The approved render reuses the prompt and settings at 1080p. It is a separate generation and can differ from the preview. See [n8n Wait webhooks](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.wait/).

## Retail estimates in USD

ClipRelay retail snapshot collected December 6, 2026. Check the [calculator](https://cliprelayai.com/calculator) before a large run. A dash means no listed tier. Video estimates multiply billed seconds by the tier rate.

| Video model | 480p / s | 720p / s | 1080p / s | 4K / s | 5 s at 720p |
|---|---:|---:|---:|---:|---:|
| Seedance 2.5 | 0.086 | 0.180 | 0.470 | 0.760 | 0.900 |
| Kling 4.0 | — | 0.1256 | 0.188 | — | 0.628 |
| Wan 3.0 | 0.023 | 0.052 | 0.110 | — | 0.260 |

| Image model | 1K / image | 2K / image | 4K / image | 20 images at 2K |
|---|---:|---:|---:|---:|
| Seedream 5.5 | 0.009 | 0.017 | — | 0.340 |
| Nano Banana Pro | 0.026 | 0.030 | 0.034 | 0.600 |

For 04, a 5-second draft is **$0.43**. Approval adds **$2.35**, bringing the total to **$2.78**. Ten drafts with three approvals total **$11.35**. For 02, add the token usage of the storyboard request. Wan and Nano Banana Pro are included for budgeting.

## Failures and safe retries

- Each video stage polls the same task up to 60 times. A transient response marked `in_progress` stays in the loop. A query error, unknown status or exhausted limit stops execution. Look up the original task before resubmitting.
- A terminal `failed` result goes to **Refund record**. Only `refund_status=refunded` confirms the 100% automatic refund for that video task. For `pending_review` or missing confirmation, check [usage and billing](https://cliprelayai.com/relay). A separate successful draft or storyboard remains billable.
- A failed download does not mean generation failed. Poll the existing ID again for a fresh signed link. Never forward the ClipRelay bearer token to a media URL, Make or a reviewer. Restrict access to execution history, which may contain private URLs and webhook headers.

## Offline verification

Run `node validate.mjs` with Node.js 22+ from the repository root. No dependencies, network, credentials or credits are required. The script checks the shipped graph, paths, environment references and fixture responses, including refund, timeout and rejection paths. It executes embedded JavaScript, so use trusted files only. It does not start n8n or verify live credentials or media generation.

## Related ClipRelay Repositories

[ClipRelay AI](https://cliprelayai.com) · [GitHub organization](https://github.com/cliprelay-ai)

[Remote MCP](https://github.com/cliprelay-ai/cliprelay-ai-mcp) · [Brand knowledge base](https://github.com/cliprelay-ai/brand-knowledge-base) · [Seedance 2.5](https://github.com/cliprelay-ai/seedance-2-5-api-starter) · [Kling 4.0](https://github.com/cliprelay-ai/kling-4-0-api-starter) · [Claude Code](https://github.com/cliprelay-ai/claude-code-gateway-setup) · [ComfyUI](https://github.com/cliprelay-ai/cliprelay-comfyui-nodes)
