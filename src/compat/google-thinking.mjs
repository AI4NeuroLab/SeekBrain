import { clampThinkingLevel } from "@earendil-works/pi-ai";

// Pi 1.2 treats Gemini 4 as a budget model and only understands levels up to
// HIGH. Keep its SDK, auth and response parser, adjusting the final native
// generation config before the request is sent.
export function googleThinkingOptions(model, options) {
  if (!model.reasoning || !/^gemini-(?:[4-9]|[1-9]\d+|pro-latest)/i.test(model.id)) return options;
  const level = clampThinkingLevel(model, options?.reasoning ?? "off");
  if (level === "off") return options;
  return {
    ...options,
    reasoning: level === "xhigh" || level === "max" ? "high" : level,
    onPayload: async (payload, physicalModel) => {
      const config = { ...payload.config, thinkingConfig: { includeThoughts: true, thinkingLevel: level.toUpperCase() } };
      const request = { ...payload, config };
      return await options?.onPayload?.(request, physicalModel) ?? request;
    },
  };
}
