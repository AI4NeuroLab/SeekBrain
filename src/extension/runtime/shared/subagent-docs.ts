import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** Keep product help in the main conversation, preserving task instructions and skills. */
export function omitSubagentDocs(pi: ExtensionAPI): void {
  pi.on("context_with_system", ({ messages }) => {
    for (const message of messages) {
      if (message.role === "system" && message.sections?.docs?.startsWith("<docs>\nPi documentation")) {
        delete message.sections.docs;
      }
    }
    return { messages };
  });
}
