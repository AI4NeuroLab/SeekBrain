type PrimaryModel = { provider: string; modelId: string };
const listeners = new Set<(model: PrimaryModel) => void>();
let pending: Promise<void> | undefined;

// Settings can open before a click in the composer has finished writing.
export function waitForModelSave() {
  return pending;
}

export function saveModelFromChat(write: Promise<void>) {
  const settled = write.catch(() => {});
  pending = settled;
  return write.finally(() => {
    if (pending === settled) pending = undefined;
  });
}

export function onPrimaryModelSaved(listener: (model: PrimaryModel) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function publishPrimaryModel(model: PrimaryModel) {
  for (const listener of listeners) listener(model);
}
