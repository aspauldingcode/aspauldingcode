export type PreviewRow = {
  id: string;
  uri?: string | null;
  manifest?: string;
  coverUrl?: string | null;
};

/** A click requests one preview. Concurrent preload and click share the request. */
export function createPreviewLoader(request: typeof fetch = fetch) {
  const inFlight = new Map<string, Promise<PreviewRow>>();

  return function load(id: string, signal?: AbortSignal): Promise<PreviewRow> {
    const existing = inFlight.get(id);
    if (existing) return existing;
    const pending = (async () => {
      const res = await request(`/api/tidal-tracks?ids=${encodeURIComponent(id)}`, { signal });
      if (!res.ok) throw new Error('Preview service unavailable');
      const body = (await res.json()) as { tracks?: PreviewRow[] };
      const row = body.tracks?.find((track) => track.id === id);
      if (!row) throw new Error('Preview response missing the selected track');
      return row;
    })().finally(() => inFlight.delete(id));
    inFlight.set(id, pending);
    return pending;
  };
}
