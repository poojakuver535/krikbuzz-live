// A tiny client for OpenAI-compatible chat APIs. Every caller must cope with
// null: the app keeps working, on rules and templates, when no model answers.
export function createLlm(providers, fetchImpl = fetch) {
  const state = providers.map((provider) => ({ ...provider, restUntil: 0 }));

  async function call(provider, { system, user, maxTokens, signal }) {
    const response = await fetchImpl(provider.url, {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.key}` },
      body: JSON.stringify({
        model: provider.model,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        response_format: { type: 'json_object' },
        max_tokens: maxTokens,
        ...(provider.reasoningEffort ? { reasoning_effort: provider.reasoningEffort } : {}),
      }),
    });
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status}`);
      error.status = response.status;
      error.retryAfter = Number(response.headers.get('retry-after')) || 0;
      throw error;
    }
    const content = (await response.json()).choices?.[0]?.message?.content ?? '';
    return JSON.parse(content.replace(/^```(?:json)?|```$/g, ''));
  }

  function restFor(error) {
    if (error.status === 429) return Math.max(30, error.retryAfter) * 1000;
    if ([400, 401, 403, 404].includes(error.status)) return 300_000; // wrong key or model: needs a human
    if (error.status) return 20_000;
    return 0; // timeout or malformed JSON: just this call failed
  }

  return {
    enabled: providers.length > 0,
    status: () => state.map(({ name, model, restUntil }) => ({ name, model, ready: restUntil < Date.now() })),

    /** Ask for a JSON object. The timeout covers all providers together. */
    async json({ system, user, maxTokens = 600, timeoutMs = 4000 }) {
      const signal = AbortSignal.timeout(timeoutMs);
      for (const provider of state) {
        if (provider.restUntil > Date.now()) continue;
        if (signal.aborted) break;
        try {
          return await call(provider, { system, user, maxTokens, signal });
        } catch (error) {
          provider.restUntil = Date.now() + restFor(error);
          console.warn(`llm ${provider.name}: ${error.message}`);
        }
      }
      return null;
    },
  };
}
