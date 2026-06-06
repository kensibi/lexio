# Lexio SDK Detailed Design Document

## 1. Overview
The Lexio SDK provides a standardized, ergonomic, and rate-limit-aware interface for developers to interact with the Lexio API. This document outlines the architectural design and API surface for the SDKs across the supported environments: **Node.js** and **Python**.

**Note:** The SDK is designed explicitly to be CLI and Execution-first. It is intended for use in backend apps and serverless functions to fetch prompts and submit comparisons. It is *not* a standalone tool for building dashboard replicas.

## 2. Core Responsibilities
Across all runtimes, the SDK is responsible for:
1. **Authentication:** Managing and attaching the `x-api-key` header to all outgoing requests.
2. **Prompt Fetching & Interpolation:** Retrieving prompt templates (`sdk-fetch-prompt` endpoint) and safely interpolating runtime variables before returning the payload to the developer.
3. **Comparison Submission:** Submitting programmatic A/B tests and model comparisons to the `submit-comparison` endpoint.
4. **Resilience & Rate Limiting:** Automatically handling `429 Too Many Requests` responses with an exponential backoff strategy (250ms, 500ms, 1000ms).
5. **Caching (Optional):** Providing an optional in-memory caching layer for prompt fetching to reduce network overhead on high-throughput applications.

---

## 3. Architecture & API Surface

### 3.1. Initialization
The client must be initialized with an API key. It should default to picking up the `LEXIO_API_KEY` environment variable.

### 3.2. Methods

#### `getPrompt(slug, variables)`
* **Description:** Fetches the active stable version of a prompt and interpolates the provided variables.
* **Endpoint:** `GET https://api.lexio.dev/functions/v1/sdk-fetch-prompt`
* **Behavior:**
    1. Sends HTTP GET request with API Key.
    2. Receives the prompt template.
    3. Injects `variables` into the template (handling missing or extra variables gracefully).
    4. Returns the final ready-to-use prompt string and model hints.

#### `submitComparison(slug, variables, output, metadata)`
* **Description:** Submits an evaluation task asynchronously to Lexio.
* **Endpoint:** `POST https://api.lexio.dev/functions/v1/submit-comparison`
* **Behavior:**
    1. Sends the request payload.
    2. Returns a `ComparisonResponse` containing the tracking ID.

#### `listPrompts(tags)`
* **Description:** Retrieves a list of stable prompts available to the authenticated API key.
* **Endpoint:** `GET https://api.lexio.dev/functions/v1/sdk-list-prompts`
* **Behavior:** Returns a paginated list of prompt metadata.

#### `listComparisons(promptSlug, limit)`
* **Description:** Retrieves recent comparisons and their results for observability.
* **Endpoint:** `GET https://api.lexio.dev/functions/v1/sdk-list-comparisons`
* **Behavior:** Returns an array of recent comparison objects and scores.

#### `getQuotaStatus()`
* **Description:** Checks the current organization's token usage and rate limit status.
* **Endpoint:** `GET https://api.lexio.dev/functions/v1/check-quotas`
* **Behavior:** Returns the remaining token budget and limit reset timestamps.

---

## 4. Runtime Implementations

### 4.1. Node.js / TypeScript (`@lexio/sdk`)
* **Environment:** Node.js 18+, Edge Runtime compatible (Cloudflare Workers, Vercel Edge).
* **HTTP Client:** Native `fetch` API.
* **Typing:** Fully typed with TypeScript. Generics can be used for variable shapes.

```typescript
import { LexioClient } from '@lexio/sdk';

const lexio = new LexioClient({ apiKey: process.env.LEXIO_API_KEY });

// Usage
const prompt = await lexio.getPrompt('onboarding-welcome', { 
    userName: 'Alice', 
    tier: 'Pro' 
});
console.log(prompt.text); // "Hello Alice, welcome to the Pro tier!"
```

### 4.2. Python (`lexio-sdk`)
* **Environment:** Python 3.8+
* **HTTP Client:** `httpx` (to support both synchronous and asynchronous usage).
* **Typing:** Type hints via `typing` module and `Pydantic` for data validation.

```python
import os
from lexio import LexioClient, AsyncLexioClient

client = LexioClient(api_key=os.environ.get("LEXIO_API_KEY"))

# Usage
prompt = client.get_prompt("onboarding-welcome", variables={
    "user_name": "Alice",
    "tier": "Pro"
})
print(prompt.text)
```



## 5. Resilience: Exponential Backoff (Standardized)

As defined in the PRD, SDK fetches (`sdk-fetch-prompt`) must not break production traffic if a rate limit is temporarily hit. 
If the API returns an HTTP `429 Too Many Requests`:

1. **Attempt 1:** Wait 250ms, then retry.
2. **Attempt 2:** Wait 500ms, then retry.
3. **Attempt 3:** Wait 1000ms, then retry.
4. **Failure:** If Attempt 3 fails, throw a custom `RateLimitExceededException` (or equivalent per runtime) detailing the limit hit.

If a `Retry-After` header is provided by the API and is greater than the current step's delay, the SDK should respect the `Retry-After` header instead.

## 6. Error Handling
The SDKs will expose standardized Error/Exception classes:
* `LexioAuthenticationError` (401 Unauthorized)
* `LexioRateLimitError` (429 Too Many Requests, after retries exhausted)
* `LexioPromptNotFoundError` (404 Not Found)
* `LexioVariableInterpolationError` (Missing required variables for a prompt)
* `LexioNetworkError` (Timeouts, DNS failures)
